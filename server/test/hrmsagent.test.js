// HRMS Configuration Agent (rule-based, Super Admin only): interpreter, routing between the three agents, preview -> confirm -> persisted+verified execution
// through the existing configuration routes, safeguards (roles, unsupported, payroll boundary), audit trail and tenant isolation.
// Runs against the throwaway hrms_test database, like the other agent tests.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const seed = require('../seed');
const app = require('../app');
const F = require('../agents/framework');
require('../agents/configAgent'); require('../agents/payrollAgent');
const H = require('../agents/hrmsAgent');
const { Organization, User, Master, Shift, LeaveType, ApprovalWorkflow, AttendanceConfig, AuditLog, CtcComponent } = require('../models');
const C = require('../configModels');
const { AgentExecution } = require('../agentModels');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };
const as = async (email, host, pw = PW) => { const a = request.agent(app); if (host) a.set('Host', host); ok(await a.post('/api/auth/login').send({ email, password: pw })); return a; };
const AG = '/api/agents';
let sa, hr, employee, acme, orgId;
const say = async (text, extra = {}, who = sa, agent = 'hrms') => ok(await who.post(`${AG}/${agent}/messages`).send({ text, ...extra }));
const go = async (id, who = sa) => ok(await who.post(`${AG}/executions/${id}/confirm`).send({}));
const top = (text, agent = 'hrms') => F.matchCommands(text, agent)[0]?.c.id;

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  await Promise.all([AgentExecution.init(), Master.init(), LeaveType.init(), Shift.init()]);
  [sa, hr, employee] = await Promise.all(['admin', 'hr', 'employee'].map((n) => as(`${n}@demohrms.com`)));
  orgId = (await Organization.findOne({ code: 'RLC' }))._id;
  const other = await Organization.create({ name: 'Acme', code: 'ACM', subdomain: 'acme' });
  await User.create({ organizationId: other._id, email: 'sa@acme.test', name: 'Acme SA', role: 'super_admin', passwordHash: await bcrypt.hash('Acme@12345', 4) });
  acme = await as('sa@acme.test', 'acme.hrms.workfonic.com', 'Acme@12345');
}, { timeout: 120000 });
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('interpreter and routing (no database)', () => {
  test('the ten example instructions map to the right HRMS command', () => {
    const cases = [['Create a new department called Legal Operations.', 'hrms.master_create'], ['Set the attendance grace period to 15 minutes.', 'hrms.attendance_rule'], ['Create a night shift from 9 PM to 6 AM.', 'hrms.shift_create'],
      ['Add a new leave type called Compensatory Off.', 'hrms.leave_type_create'], ['Make manager approval mandatory for leave requests.', 'hrms.workflow_set'], ['Add two interview rounds to the recruitment pipeline.', 'hrms.pipeline_rounds'],
      ['Make the Aadhaar document mandatory during onboarding.', 'hrms.doc_category'], ['Allow candidates to replace rejected documents.', 'hrms.doc_category'], ['Create an approval workflow for employee document requests.', 'hrms.workflow_set'],
      ['Restrict attendance access to HR Admin and Managers.', 'hrms.unsupported']];
    for (const [t, id] of cases) assert.equal(top(t), id, t);
  });
  test('synonyms and variations', () => {
    assert.equal(top('please set up a new branch named Pune'), 'hrms.master_create');
    assert.equal(top('add a designation called Senior Counsel'), 'hrms.master_create');
    assert.equal(top('Deactivate the Legal Operations department'), 'hrms.master_status');
    assert.equal(top('change the timezone to Asia/Kolkata'), 'hrms.org_settings');
    assert.equal(top('Financial year starts in April'), 'hrms.org_settings');
    assert.equal(top('Set Casual Leave entitlement to 12 days'), 'hrms.leave_type_update');
    assert.equal(top('Disable candidate document upload'), 'hrms.hiring_setting');
    assert.equal(top('Delete the Legal Operations department'), 'hrms.destructive');
    assert.equal(top('What can you configure?'), 'hrms.capabilities');
    assert.equal(top('List the leave types'), 'hrms.show');
  });
  test('payroll wording goes to the payroll boundary, never to an HRMS command; payroll agents are untouched', () => {
    for (const t of ['Set Basic to 50% of CTC', 'Run payroll for November 2026', 'Change the PF contribution rate', 'Generate payslips']) assert.equal(top(t), 'hrms.payroll_boundary', t);
    assert.equal(top('Create a department called Payroll Operations'), 'hrms.master_create');
    assert.equal(top('Run payroll for November 2026', 'payroll'), 'payroll.run');
    assert.equal(top('Set Basic to 50% of CTC', 'config'), 'config.component_rule');
    assert.equal(top('Create a new department called Legal Operations', 'config'), undefined); // HRMS wording does not run in a payroll agent
    assert.equal(top('Create a new department called Legal Operations', 'payroll'), undefined);
  });
  test('parameter extraction', () => {
    assert.deepEqual(H.parseWindow('from 9 PM to 6 AM'), { startTime: '21:00', endTime: '06:00' });
    assert.deepEqual(H.parseWindow('09:30 to 18:30'), { startTime: '09:30', endTime: '18:30' });
    assert.equal(H.parseWindow('from 9 to 6'), undefined); // ambiguous: asked, never guessed
    assert.deepEqual(H.parseAttendance('Set grace period to 15 minutes').ch, { gracePeriodMinutes: 15 });
    assert.deepEqual(H.parseAttendance('Allow 3 late arrivals per month then half day').ch.lateComing, { allowedPerMonth: 3, action: 'half_day' });
    assert.deepEqual(H.parseAttendance('Set Saturday and Sunday as weekly off').ch, { weeklyOff: [0, 6], workingDays: [1, 2, 3, 4, 5] });
    assert.deepEqual(H.parseAttendance('set the grace period').need, ['gracePeriodMinutes']);
    assert.deepEqual(H.approversOf('reporting manager then HR'), ['reporting_manager', 'role:hr_admin']);
    assert.equal(H.reqTypeOf(' employee document requests '), 'employee_request');
    assert.deepEqual(H.leaveProps('carry forward up to 5 days'), { carryForward: true, maxCarryForward: 5 });
    assert.deepEqual(H.docChanges('Make PAN mandatory'), { mandatory: true });
    assert.deepEqual(H.roundSpec('Add two interview rounds'), { count: 2, types: ['custom', 'custom'], name: undefined });
    assert.equal(H.orgValue('financialYearStartMonth', 'Financial year starts in April'), 4);
  });
  test('no LLM or AI client is loaded', () => {
    assert.ok(!Object.keys(require('../../package.json').dependencies).some((d) => /openai|anthropic|langchain|gemini|generative-ai|llama|transformers/i.test(d)));
  });
});

describe('access and agent listing', () => {
  test('three agents are listed; only the Super Admin reaches the HRMS agent', async () => {
    assert.deepEqual(ok(await sa.get(AG)).agents.map((a) => a.id).sort(), ['config', 'hrms', 'payroll']);
    for (const who of [hr, employee]) assert.equal((await who.post(`${AG}/hrms/messages`).send({ text: 'Create a department called X' })).status, 403);
    assert.equal((await request(app).post(`${AG}/hrms/messages`).send({ text: 'x' })).status, 401);
  });
  test('an HRMS instruction in a payroll agent points to the HRMS agent and changes nothing; payroll words in the HRMS agent point to the payroll agents', async () => {
    const a = await say('Create a new department called Zeta Unit', {}, sa, 'config');
    assert.equal(a.status, 'clarification'); assert.equal(a.clarification.kind, 'agent'); assert.equal(a.clarification.switchTo, 'hrms');
    assert.equal(await Master.countDocuments({ organizationId: orgId, name: 'Zeta Unit' }), 0);
    const b = await say('Set Basic to 50% of CTC'), c = await say('Run payroll for November 2026');
    assert.equal(b.status, 'executed'); assert.equal(b.result.data.switchTo, 'config'); assert.equal(c.result.data.switchTo, 'payroll');
  });
});

describe('organization structure', () => {
  test('preview first, nothing saved until confirmed, then persisted and audited', async () => {
    const p = await say('Create a new department called Legal Operations.');
    assert.equal(p.status, 'awaiting_confirmation'); assert.match(p.plan.summary, /Legal Operations/);
    assert.equal(await Master.countDocuments({ organizationId: orgId, kind: 'department', name: 'Legal Operations' }), 0);
    const done = await go(p.id);
    assert.equal(done.status, 'executed', JSON.stringify(done)); assert.match(done.message, /saved and active/);
    const m = await Master.findOne({ organizationId: orgId, kind: 'department', name: 'Legal Operations' }); assert.ok(m && m.active && m.code);
    const row = await AgentExecution.findOne({ _id: p.id }).lean();
    assert.ok(row.userId && row.instruction && row.commandId === 'hrms.master_create' && row.params.kind === 'department' && row.confirmation.byName && row.plan.details.next.name === 'Legal Operations' && row.after.name && row.executedAt);
    for (const a of ['Agent Instruction', 'Agent Action Confirmed', 'Agent Action Executed', 'Department Created']) assert.ok(await AuditLog.countDocuments({ organizationId: orgId, action: a }), a);
    assert.equal((await say('Create a new department called Legal Operations')).status, 'rejected'); // duplicate
  });
  test('a sub-department asks for its parent, then is created under it', async () => {
    const q = await say('Add a sub-department called Contracts');
    assert.equal(q.status, 'clarification'); assert.equal(q.clarification.param, 'department');
    const p = await say('Legal Operations', { replyTo: q.id }); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p));
    assert.equal((await go(p.id)).status, 'executed');
    const parent = await Master.findOne({ organizationId: orgId, kind: 'department', name: 'Legal Operations' });
    assert.equal(String((await Master.findOne({ organizationId: orgId, kind: 'subDepartment', name: 'Contracts' })).parentId), String(parent._id));
  });
  test('deactivate is previewed, confirmed and verified; delete is refused', async () => {
    const p = await say('Deactivate the Legal Operations department'); assert.equal(p.status, 'awaiting_confirmation');
    assert.equal((await go(p.id)).status, 'executed'); assert.equal((await Master.findOne({ organizationId: orgId, kind: 'department', name: 'Legal Operations' })).active, false);
    assert.equal((await say('Delete the Legal Operations department')).status, 'rejected');
    assert.ok(await Master.exists({ organizationId: orgId, name: 'Legal Operations' }));
  });
});

describe('attendance, shifts, holidays', () => {
  test('grace period', async () => {
    const q = await say('Set the grace period'); assert.equal(q.status, 'clarification');
    const p = await say('Set the attendance grace period to 10 minutes.'); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p)); assert.equal(p.plan.details.proposed['Grace period (minutes)'], 10);
    assert.notEqual((await AttendanceConfig.findOne({ organizationId: orgId }))?.gracePeriodMinutes, 10); // nothing saved until confirmed
    assert.equal((await go(p.id)).status, 'executed'); assert.equal((await AttendanceConfig.findOne({ organizationId: orgId })).gracePeriodMinutes, 10);
    assert.equal((await say('Set the attendance grace period to 15 minutes.')).status, 'awaiting_confirmation'); // a real change again (and left unconfirmed)
    assert.equal((await say('Set the attendance grace period to 10 minutes')).status, 'rejected'); // already the value
    assert.equal((await say('Set the attendance grace period to 500 minutes')).status, 'rejected'); // validated before any preview
  });
  test('night shift crossing midnight; ambiguous times are asked', async () => {
    const amb = await say('Create a morning shift from 9 to 6'); assert.equal(amb.status, 'clarification'); assert.equal(amb.clarification.param, 'window');
    assert.equal((await say('Create a night shift from 9 PM to 6 AM.')).status, 'rejected'); // the seed already has a Night Shift: no duplicates
    const p = await say('Create a late night shift from 9 PM to 6 AM.'); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p)); assert.equal(p.plan.details.type, 'overnight');
    assert.equal((await go(p.id)).status, 'executed');
    const s = await Shift.findOne({ organizationId: orgId, name: 'Late Night Shift' }); assert.ok(s); assert.equal(s.type, 'overnight'); assert.equal(s.startTime, '21:00'); assert.equal(s.endTime, '06:00');
  });
  test('holiday calendar and holiday', async () => {
    const c = await say('Create a 2027 holiday calendar'); assert.equal(c.status, 'awaiting_confirmation'); assert.equal((await go(c.id)).status, 'executed');
    const h = await say('Add Founders Day as a company holiday on 2027-03-15 to the 2027 Holiday Calendar'); assert.equal(h.status, 'awaiting_confirmation', JSON.stringify(h));
    assert.equal((await go(h.id)).status, 'executed');
    assert.equal((await say('Add Founders Day as a holiday on 2026-03-15 to the 2027 Holiday Calendar')).status, 'rejected'); // outside the calendar year
  });
});

describe('leave and approval workflows', () => {
  test('create a leave type, then change it', async () => {
    const p = await say('Add a new leave type called Compensatory Off.'); assert.equal(p.status, 'awaiting_confirmation'); assert.equal((await go(p.id)).status, 'executed');
    const l = await LeaveType.findOne({ organizationId: orgId, name: 'Compensatory Off' }); assert.ok(l && l.active && l.paid);
    const u = await say('Set Compensatory Off entitlement to 6 days'); assert.equal(u.status, 'awaiting_confirmation', JSON.stringify(u));
    assert.equal((await go(u.id)).status, 'executed'); assert.equal((await LeaveType.findById(l._id)).annualEntitlement, 6);
    const cf = await say('Allow carry forward for Compensatory Off'); assert.equal(cf.status, 'clarification'); // the limit is asked, never guessed
    await sa.post(`${AG}/executions/${cf.id}/cancel`).send({});
  });
  test('manager approval for leave: preview, confirm, persisted; repeating it is refused', async () => {
    const p = await say('Make manager approval mandatory for leave requests.'); assert.equal(p.status, 'rejected'); assert.match(p.message, /already/); // the seeded leave workflow starts with the reporting manager
    const d = await say('Make department head approval mandatory for leave requests.'); assert.equal(d.status, 'awaiting_confirmation', JSON.stringify(d));
    assert.match(d.plan.warnings.join(' '), /already pending/);
    assert.equal((await go(d.id)).status, 'executed');
    const w = await ApprovalWorkflow.findOne({ organizationId: orgId, requestType: 'leave', active: true }); assert.deepEqual(w.levels.sort((a, b) => a.sequence - b.sequence).slice(0, 2).map((l) => l.approverType), ['department_head', 'reporting_manager']);
    assert.equal((await say('Make department head approval mandatory for leave requests')).status, 'rejected');
  });
  test('a new workflow asks for approvers; unsupported routing features are refused, not faked', async () => {
    const q = await say('Create an approval workflow for employee document requests.'); assert.equal(q.status, 'clarification'); assert.equal(q.clarification.param, 'approvers');
    const p = await say('reporting manager then HR', { replyTo: q.id }); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p));
    assert.equal((await go(p.id)).status, 'executed');
    assert.equal((await ApprovalWorkflow.findOne({ organizationId: orgId, requestType: 'employee_request', active: true })).levels.length, 2);
    const r = await say('Make leave approval escalate to the department head after 2 days'); assert.equal(r.status, 'rejected'); assert.match(r.message, /not supported/);
    assert.equal((await say('Create a parallel approval workflow for separation with HR and manager')).status, 'rejected');
  });
});

describe('recruitment and onboarding', () => {
  test('document rules: mandatory / optional, applies to a named category', async () => {
    const p = await say('Make the PAN document mandatory during onboarding'); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p));
    assert.equal((await go(p.id)).status, 'executed'); assert.equal((await C.DocumentCategory.findOne({ organizationId: orgId, key: 'pan' })).mandatory, true);
    assert.equal((await say('Make the Aadhaar document mandatory')).status, 'rejected'); // already mandatory
    const all = await say('Do not allow candidates to replace documents'); assert.equal(all.status, 'awaiting_confirmation', JSON.stringify(all)); await sa.post(`${AG}/executions/${all.id}/cancel`).send({});
    const sw = await say('Disable candidate document upload'); assert.equal(sw.status, 'awaiting_confirmation'); assert.match(sw.plan.warnings.join(' '), /High impact/);
    assert.equal((await go(sw.id)).status, 'executed'); assert.equal((await C.RecruitmentSetting.findOne({ organizationId: orgId })).candidateDocumentUpload, false);
  });
  test('interview rounds are added to a pipeline stage and published; no pipeline is reported plainly', async () => {
    const none = await say('Add two interview rounds to the recruitment pipeline'); assert.equal(none.status, 'rejected'); assert.match(none.message, /no recruitment pipeline/i);
    const stages = [{ name: 'Applied', kind: 'open' }, { name: 'Interview', kind: 'open' }, { name: 'Hired', kind: 'hired' }, { name: 'Rejected', kind: 'rejected' }];
    const t = ok(await sa.post('/api/hiring-config/templates').send({ kind: 'pipeline', name: 'Standard Hiring', departmentIds: [], content: { stages } }), 201);
    ok(await sa.post(`/api/hiring-config/templates/${t.id}/publish`).send({}));
    const p = await say('Add two interview rounds to the recruitment pipeline'); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p)); assert.equal(p.plan.details.stage, 'Interview');
    assert.equal((await go(p.id)).status, 'executed');
    const back = ok(await sa.get(`/api/hiring-config/templates/${t.id}`)); assert.equal(back.content.stages.find((s) => s.name === 'Interview').rounds.length, 2); assert.equal(back.publishedVersion, 2); assert.equal(back.dirty, false);
  });
  test('an onboarding task', async () => {
    const p = await say('Add an onboarding task called Laptop Setup owned by IT, due 2 days before joining'); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p)); assert.equal(p.plan.details.owner, 'IT');
    assert.equal((await go(p.id)).status, 'executed');
    const o = await say('Add an onboarding task called Buddy Intro'); assert.equal(o.status, 'clarification'); assert.equal(o.clarification.param, 'ownerType'); await sa.post(`${AG}/executions/${o.id}/cancel`).send({});
  });
});

describe('safeguards: roles, unsupported, payroll boundary', () => {
  test('nothing that has no backend is claimed as done', async () => {
    for (const t of ['Restrict attendance access to HR Admin and Managers.', 'Create a cost centre called Mumbai Ops', 'Set the probation period to 6 months', 'Add an overtime policy', 'Create a new role called Auditor']) {
      const r = await say(t); assert.equal(r.status, 'rejected', `${t}: ${JSON.stringify(r)}`); assert.match(r.message, /cannot do that|not supported/i);
    }
    assert.equal(await Master.countDocuments({ organizationId: orgId, name: /Mumbai Ops/ }), 0);
  });
  test('role assignment never touches Super Admin, itself or grants Super Admin; others are previewed with the access gained', async () => {
    assert.equal((await say('Assign the Super Admin role to employee@demohrms.com')).status, 'rejected');
    assert.equal((await say('Change the role of admin@demohrms.com to Employee')).status, 'rejected'); // self / primary Super Admin
    const p = await say('Assign the HR Admin role to employee@demohrms.com'); assert.equal(p.status, 'awaiting_confirmation', JSON.stringify(p));
    assert.match(p.plan.warnings.join(' '), /GIVES/); assert.ok(!JSON.stringify(p.plan).includes('employee@demohrms.com')); // masked in chat
    assert.equal((await User.findOne({ organizationId: orgId, email: 'employee@demohrms.com' })).role, 'employee'); // unchanged before confirmation
    assert.equal((await go(p.id)).status, 'executed'); assert.equal((await User.findOne({ organizationId: orgId, email: 'employee@demohrms.com' })).role, 'hr_admin');
    assert.equal((await User.findOne({ organizationId: orgId, role: 'super_admin', isPrimary: true })).role, 'super_admin');
  });
  test('payroll configuration is not changed by the HRMS agent', async () => {
    const before = await CtcComponent.countDocuments({ organizationId: orgId });
    await say('Set Basic to 50% of CTC'); await say('Add a new monthly allowance named Travel of 2000');
    assert.equal(await CtcComponent.countDocuments({ organizationId: orgId }), before);
  });
  test('read-only commands change nothing and describe the supported scope', async () => {
    const s = await say('Show the departments'); assert.equal(s.status, 'executed'); assert.match(s.message, /Engineering|Human Resources|Legal/);
    const c = await say('What can you configure?'); assert.equal(c.status, 'executed'); assert.match(c.message, /Not available/); assert.match(c.message, /Payroll Configuration and Payroll Processing/);
    assert.equal((await say('Show roles')).status, 'executed');
  });
});

describe('tenant isolation and history', () => {
  test("another organization's Super Admin cannot confirm or see this organization's plan or configuration", async () => {
    const p = await say('Create a new department called Secret Unit');
    assert.equal((await acme.post(`${AG}/executions/${p.id}/confirm`).send({})).status, 404);
    await sa.post(`${AG}/executions/${p.id}/cancel`).send({});
    assert.equal(await Master.collection.countDocuments({ name: 'Secret Unit' }), 0);
    const a = await say('Show the departments', {}, acme); assert.ok(!/Legal Operations/.test(a.message));
    const mine = ok(await sa.get(`${AG}/history?agentId=hrms`)).items, theirs = ok(await acme.get(`${AG}/history?agentId=hrms`)).items;
    assert.ok(mine.length > 10 && mine.every((x) => x.agentId === 'hrms')); assert.ok(theirs.every((x) => x.agentId === 'hrms')); assert.ok(!theirs.some((x) => /Legal Operations/.test(x.instruction)));
  });
  test('an organization-scoped create lands in the caller\'s organization only', async () => {
    const p = await say('Create a new department called Acme Only', {}, acme); assert.equal(p.status, 'awaiting_confirmation'); assert.equal((await go(p.id, acme)).status, 'executed');
    assert.equal(await Master.countDocuments({ organizationId: orgId, name: 'Acme Only' }), 0);
    assert.equal(await Master.collection.countDocuments({ name: 'Acme Only' }), 1);
  });
});
