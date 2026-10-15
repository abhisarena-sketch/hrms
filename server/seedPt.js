// Seeds Professional Tax slabs by state for every organization that doesn't have a PT rule for that state yet. Idempotent: `npm run seed:pt`.
// Source: https://www.indpayroll.com/blog/professional-tax-slab-rates-by-state-in-india-2026-complete-guide plus a later state-wise list supplied by the business (Karnataka, Madhya Pradesh revised; Assam, Chhattisgarh, Tripura, Meghalaya, Sikkim, Bihar, Jharkhand, Manipur added).
// Slabs use whole-rupee boundaries ("up to 7,500" then "7,501 to 10,000"). Verify against each state's current notification before payroll relies on them.
const connect = require('../db');
const { Organization, StatutoryRule, PayrollStatutoryRecord } = require('./models');

const s = (from, to, amount, monthOverrides) => ({ from, ...(to != null && { to }), amount, ...(monthOverrides && { monthOverrides }) });
const HALF_YEARLY = { frequency: 'half_yearly', deductionMonths: [3, 9] }; // amounts are per half-year, deducted in March and September

const ANNUAL = { frequency: 'annual', deductionMonths: [3] };
const PT_RULES = [
  { state: 'Maharashtra', slabs: [s(0, 7500, 0), s(7501, 10000, 175), s(10001, null, 200, [{ month: 2, amount: 300 }])] }, // February 300 brings the year to 2,500
  { state: 'Karnataka', slabs: [s(0, 25000, 0), s(25001, null, 200, [{ month: 2, amount: 300 }])] }, // February 300 brings the year to 2,500
  { state: 'West Bengal', slabs: [s(0, 10000, 0), s(10001, 15000, 110), s(15001, 25000, 130), s(25001, 40000, 150), s(40001, null, 200)] },
  { state: 'Andhra Pradesh', slabs: [s(0, 15000, 0), s(15001, 20000, 150), s(20001, null, 200)] },
  { state: 'Telangana', slabs: [s(0, 15000, 0), s(15001, 20000, 150), s(20001, null, 200)] },
  { state: 'Tamil Nadu', ...HALF_YEARLY, slabs: [s(0, 21000, 0), s(21001, 30000, 135), s(30001, 45000, 315), s(45001, 60000, 690), s(60001, 75000, 1025), s(75001, null, 1250)] },
  { state: 'Gujarat', slabs: [s(0, 5999, 0), s(6000, 8999, 80), s(9000, 11999, 150), s(12000, null, 200)] },
  { state: 'Madhya Pradesh', slabs: [s(0, 18750, 0), s(18751, 25000, 125), s(25001, 33333, 166, [{ month: 3, amount: 174 }]), s(33334, null, 208, [{ month: 3, amount: 212 }])] }, // annual income slabs shown per month; March is the last month
  { state: 'Kerala', ...HALF_YEARLY, slabs: [s(0, 11999, 0), s(12000, 17999, 120), s(18000, 29999, 180), s(30000, 44999, 300), s(45000, 59999, 450), s(60000, 74999, 600), s(75000, 99999, 750), s(100000, 124999, 1000), s(125000, null, 1250)] },
  { state: 'Assam', slabs: [s(0, 15000, 0), s(15001, 24999, 180), s(25000, null, 208)] },
  { state: 'Chhattisgarh', slabs: [s(0, 12500, 0), s(12501, 16666, 125), s(16667, null, 208)] },
  { state: 'Tripura', slabs: [s(0, 7500, 0), s(7501, 15000, 100), s(15001, null, 208)] },
  { state: 'Meghalaya', slabs: [s(0, 4166, 0), s(4167, 6250, 16), s(6251, 8333, 25), s(8334, 12500, 41), s(12501, 16666, 60), s(16667, 20833, 83), s(20834, null, 208)] },
  { state: 'Sikkim', slabs: [s(0, 20000, 0), s(20001, 30000, 125), s(30001, null, 200)] },
  // Annual-income states: slabs are the annual income / 12 as a monthly wage, the yearly amount is deducted once, in March
  { state: 'Bihar', ...ANNUAL, slabs: [s(0, 25000, 0), s(25001, 41666, 1000), s(41667, 83333, 2000), s(83334, null, 2500)] },
  { state: 'Jharkhand', ...ANNUAL, slabs: [s(0, 25000, 0), s(25001, 41666, 1200), s(41667, 66666, 1800), s(66667, 83333, 2100), s(83334, null, 2500)] },
  { state: 'Manipur', ...ANNUAL, slabs: [s(0, 4166, 0), s(4167, 6250, 1200), s(6251, 8333, 2000), s(8334, null, 2500)] },
];

async function seedPtFor(orgId) {
  let created = 0, updated = 0;
  for (const r of PT_RULES) {
    const have = await StatutoryRule.findOne({ organizationId: orgId, ruleType: 'pt', state: r.state });
    if (have) { // a seeded, never-revised rule is brought in line with the data above, unless payroll has already run
      if (have.createdByName === 'System' && have.version === 1 && !(await PayrollStatutoryRecord.exists({ organizationId: orgId }))) {
        have.set({ frequency: 'monthly', deductionMonths: [], ...r }); if (have.isModified()) { await have.save(); updated++; }
      }
      continue;
    }
    await StatutoryRule.create({ frequency: 'monthly', roundingRule: 'nearest', decimalPrecision: 0, ...r, organizationId: orgId, ruleType: 'pt', name: `${r.state} PT`,
      effectiveFrom: new Date('2026-04-01'), status: 'active', version: 1, createdByName: 'System', updatedByName: 'System' }); created++;
  }
  return created + updated;
}

module.exports = { seedPtFor, PT_RULES };

if (require.main === module) {
  connect().then(async () => {
    let created = 0;
    for (const o of await Organization.find().select('_id')) created += await seedPtFor(o._id);
    console.log('seed:pt', { created });
    process.exit(0);
  }).catch((e) => { console.error('seed:pt failed:', e.message); process.exit(1); });
}
