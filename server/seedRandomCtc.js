// DEV ONLY: gives every current employee a random Annual CTC and the standard salary structure (`npm run seed:random-ctc`).
// Adds the standard components if missing, then writes one CtcAssignment per employee that has none; never touches existing assignments.
const { Organization, Employee, User, CtcAssignment, PfConfig, WageRule, CtcComponent, FORMER } = require('./models');
const { seedSalaryStructureFor } = require('./seedSalaryStructure');
const C = require('./ctc');

const FROM = new Date('2026-04-01');
const randomCtc = () => (30 + Math.floor(Math.random() * 271)) * 10000; // 3,00,000 to 30,00,000 in steps of 10,000

require('../db')().then(async () => {
  const stats = { assigned: 0, skipped: 0, blocked: 0 };
  for (const org of await Organization.find().select('_id')) {
    const added = await seedSalaryStructureFor(org._id);
    const [components, pfConfigs, wageRules, by] = await Promise.all([CtcComponent.find({ organizationId: org._id }).lean(), PfConfig.find({ organizationId: org._id }).lean(), WageRule.find({ organizationId: org._id, status: 'active' }).lean(),
      User.findOne({ organizationId: org._id, role: 'super_admin' }).lean()]);
    if (!by) continue;
    const have = new Set((await CtcAssignment.find({ organizationId: org._id }).select('employeeId').lean()).map((a) => String(a.employeeId)));
    for (const e of await Employee.find({ organizationId: org._id, employmentStatus: { $nin: FORMER } })) {
      if (have.has(String(e._id))) { stats.skipped++; continue; }
      const inputs = { ANNUAL_CTC: randomCtc() }, context = { state: e.currentState || '' };
      const result = C.calculate({ components, pfConfigs, wageRules, ctx: { asOf: FROM, inputs, ...context } });
      if (result.minimumWage.blocked || (result.reconciliation && !result.reconciliation.ok)) { stats.blocked++; continue; }
      await CtcAssignment.create({ organizationId: org._id, employeeId: e._id, employeeCode: e.employeeId, effectiveFrom: FROM, inputs, context, snapshot: result, assignedBy: by._id, assignedByName: by.name });
      stats.assigned++;
    }
    console.log(String(org._id), { componentsAdded: added });
  }
  console.log('seed:random-ctc', stats);
  process.exit(0);
}).catch((e) => { console.error('seed:random-ctc failed:', e.message); process.exit(1); });
