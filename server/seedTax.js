// Seeds the FY 2026-27 TDS regimes (new + old) for every organization that doesn't have them yet. Idempotent: `npm run seed:tax`.
// Slabs/rebate follow the FY 2025-26 rates carried forward; verify against the current Finance Act before payroll relies on them.
const connect = require('../db');
const { Organization, StatutoryRule } = require('./models');

const FY = '2026-27';
const base = { ruleType: 'tds', financialYear: FY, effectiveFrom: new Date('2026-04-01'), status: 'active', version: 1, cessRate: 4 };
const REGIMES = [
  { ...base, name: 'New regime FY26-27', regime: 'new', regimeName: 'New regime', standardDeduction: 75000, rebateLimit: 1200000, rebateAmount: 60000, allowDeclarations: false,
    taxSlabs: [{ from: 0, to: 400000, rate: 0 }, { from: 400000, to: 800000, rate: 5 }, { from: 800000, to: 1200000, rate: 10 }, { from: 1200000, to: 1600000, rate: 15 }, { from: 1600000, to: 2000000, rate: 20 }, { from: 2000000, to: 2400000, rate: 25 }, { from: 2400000, rate: 30 }],
    surcharge: [{ from: 5000000, to: 10000000, rate: 10 }, { from: 10000000, to: 20000000, rate: 15 }, { from: 20000000, rate: 25 }] }, // new regime surcharge is capped at 25%
  { ...base, name: 'Old regime FY26-27', regime: 'old', regimeName: 'Old regime', standardDeduction: 50000, rebateLimit: 500000, rebateAmount: 12500, allowDeclarations: true,
    deductionSections: [{ code: '80C', name: 'Investments (PF, PPF, ELSS, insurance)', limit: 150000 }, { code: '80D', name: 'Medical insurance', limit: 100000 }, { code: '80CCD1B', name: 'NPS (additional)', limit: 50000 }, { code: '24B', name: 'Home loan interest', limit: 200000 }],
    taxSlabs: [{ from: 0, to: 250000, rate: 0 }, { from: 250000, to: 500000, rate: 5 }, { from: 500000, to: 1000000, rate: 20 }, { from: 1000000, rate: 30 }],
    surcharge: [{ from: 5000000, to: 10000000, rate: 10 }, { from: 10000000, to: 20000000, rate: 15 }, { from: 20000000, to: 50000000, rate: 25 }, { from: 50000000, rate: 37 }] },
];

async function seedTaxFor(orgId) {
  let created = 0;
  for (const r of REGIMES) {
    if (await StatutoryRule.exists({ organizationId: orgId, ruleType: 'tds', financialYear: FY, regime: r.regime })) continue;
    await StatutoryRule.create({ ...r, organizationId: orgId, createdByName: 'System', updatedByName: 'System' }); created++;
  }
  return created;
}

async function seedTax() {
  let created = 0;
  for (const org of await Organization.find().select('_id')) created += await seedTaxFor(org._id);
  return { created };
}

module.exports = seedTax; seedTax.REGIMES = REGIMES; seedTax.seedTaxFor = seedTaxFor;

if (require.main === module) connect().then(seedTax).then((r) => { console.log('seed:tax', r); process.exit(0); }).catch((e) => { console.error('seed:tax failed:', e.message); process.exit(1); });
