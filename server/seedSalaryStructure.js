// Adds the standard salary-structure components (formulas only, no amounts) to organizations that lack them.
// `npm run seed:salary-structure`. Never overwrites an existing component, never assigns anything to an employee, never runs payroll.
// Amounts are monthly (payroll pays monthly components); annual = monthly x 12 and reconciles to the CTC.
// Every figure comes from the Annual CTC given at calculation time and from the organization's PF configuration (rate, ceiling, cap).
// An organization with no components yet gets them active; one that already has components gets them inactive, for an admin to review and activate.
const { Organization, CtcComponent } = require('./models');

const STRUCTURE = [
  { name: 'Basic Salary', code: 'BASIC', type: 'earning', calculationType: 'formula', formula: 'ANNUAL_CTC * 0.5 / 12', basicWage: true },
  { name: 'HRA', code: 'HRA', type: 'earning', calculationType: 'formula', formula: 'BASIC * 0.5' },
  // PF components are statutory: the payroll statutory step replaces them with the PF-configuration calculation, so PF is never counted twice
  { name: 'Employer PF', code: 'EMPLOYER_PF', type: 'employer_contribution', calculationType: 'statutory', statutory: { kind: 'pf', side: 'employer' } },
  { name: 'Employee PF', code: 'EMPLOYEE_PF', type: 'deduction', includeInCtc: false, calculationType: 'statutory', statutory: { kind: 'pf', side: 'employee' } },
  // 15 days' wages per 26 working days, accrued monthly: monthly basic * 15 / 26 / 12
  { name: 'Gratuity', code: 'GRATUITY', type: 'employer_contribution', calculationType: 'formula', formula: 'BASIC * 15 / 26 / 12' },
  // percentage of Basic; an admin changes the percentage or switches it to a formula
  { name: 'Performance Bonus', code: 'PERFORMANCE_BONUS', type: 'earning', category: 'bonus', calculationType: 'percentage', percentage: 0, percentOf: 'BASIC' },
  { name: 'Special Allowance', code: 'SPECIAL_ALLOWANCE', type: 'earning', calculationType: 'formula', formula: 'ANNUAL_CTC / 12 - (BASIC + HRA + EMPLOYER_PF + GRATUITY + PERFORMANCE_BONUS)' },
];

async function seedSalaryStructureFor(orgId) {
  const fresh = !(await CtcComponent.exists({ organizationId: orgId }));
  const have = new Set((await CtcComponent.find({ organizationId: orgId }).select('code').lean()).map((c) => c.code));
  let created = 0;
  for (const [i, c] of STRUCTURE.entries()) {
    if (have.has(c.code)) continue;
    await CtcComponent.create({ ...c, organizationId: orgId, frequency: 'monthly', effectiveFrom: new Date('2026-04-01'), status: fresh ? 'active' : 'inactive', displayOrder: 100 + i,
      roundingRule: 'nearest', decimalPrecision: 2, createdByName: 'System', updatedByName: 'System' });
    created++;
  }
  return created;
}

module.exports = { seedSalaryStructureFor, STRUCTURE };

if (require.main === module) {
  require('../db')().then(async () => {
    let created = 0;
    for (const o of await Organization.find().select('_id')) created += await seedSalaryStructureFor(o._id);
    console.log('seed:salary-structure', { created });
    process.exit(0);
  }).catch((e) => { console.error('seed:salary-structure failed:', e.message); process.exit(1); });
}
