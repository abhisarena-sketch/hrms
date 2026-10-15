// Default statutory rules every organization starts with: PF, ESI and the FY 2026-27 TDS regimes. Inserts only what is missing, so it is safe to re-run
// (`npm run seed:statutory` adds them to existing organizations). Professional Tax and LWF vary by state and are configured per organization.
// Rates follow the current law as given by the business (PF wage ceiling Rs 25,000); verify before payroll relies on them.
const { Organization, PfConfig, StatutoryRule, CtcComponent } = require('./models');
const { seedTaxFor } = require('./seedTax');

const EFFECTIVE_FROM = new Date('2026-04-01');
const SYSTEM = { createdByName: 'System', updatedByName: 'System' };

async function seedStatutoryFor(orgId) {
  let created = 0;
  // Employer-paid challan charges: EPF admin 0.5% (min Rs 500 a month), EDLI 0.5% on wages up to Rs 25,000, EDLI admin 0%
  const CHARGES = { adminChargeRate: 0.5, adminChargeMin: 500, edliRate: 0.5, edliWageCeiling: 25000, edliAdminRate: 0 };
  if (!(await PfConfig.exists({ organizationId: orgId }))) {
    // PF wage = Basic. An organization without a BASIC component keeps the list blank (all earnings) until it picks one.
    const hasBasic = await CtcComponent.exists({ organizationId: orgId, code: 'BASIC' });
    await PfConfig.create({ organizationId: orgId, name: 'EPF', employeeRate: 12, employerRate: 12, wageCeiling: 25000, epsRate: 8.33, epsWageCeiling: 25000,
      applicableComponents: hasBasic ? ['BASIC'] : [], effectiveFrom: EFFECTIVE_FROM, status: 'active', ...CHARGES, ...SYSTEM }); created++;
  } else {
    // A configuration this seeder created earlier has no charges yet: fill them in. One the user made or edited is never touched.
    const r = await PfConfig.updateOne({ organizationId: orgId, createdByName: 'System', adminChargeRate: { $exists: false }, edliRate: { $exists: false } }, { $set: CHARGES });
    created += r.modifiedCount;
  }
  if (!(await StatutoryRule.exists({ organizationId: orgId, ruleType: 'esi' }))) {
    await StatutoryRule.create({ organizationId: orgId, ruleType: 'esi', name: 'ESI', employeeRate: 0.75, employerRate: 3.25, eligibility: { maxWage: 21000 },
      roundingRule: 'up', decimalPrecision: 0, effectiveFrom: EFFECTIVE_FROM, status: 'active', version: 1, ...SYSTEM }); created++;
  }
  return created + (await seedTaxFor(orgId));
}

module.exports = { seedStatutoryFor };

if (require.main === module) {
  require('../db')().then(async () => {
    let created = 0;
    for (const o of await Organization.find().select('_id')) created += await seedStatutoryFor(o._id);
    console.log('seed:statutory', { created });
    process.exit(0);
  }).catch((e) => { console.error('seed:statutory failed:', e.message); process.exit(1); });
}
