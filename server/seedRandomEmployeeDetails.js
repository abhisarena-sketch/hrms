// DEV ONLY: fills in the payroll details an employee is missing, with random but well-formed values (`npm run seed:random-details`).
// State, PAN, bank account, UAN, ESI number, tax regime for 2026-27, and department / designation / location. Never overwrites a value that is already set.
const { Organization, Employee, Master, EmployeeTaxDetail } = require('./models');
const { encrypt, blindIndex } = require('./crypto');

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const digits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n) => Array.from({ length: n }, () => pick([...'ABCDEFGHJKLMNPRSTUVWXY'])).join('');
const STATES = ['Maharashtra', 'Karnataka', 'West Bengal', 'Tamil Nadu', 'Telangana']; // each has a Professional Tax rule
const BANKS = [['HDFC Bank', 'HDFC'], ['ICICI Bank', 'ICIC'], ['State Bank of India', 'SBIN'], ['Axis Bank', 'UTIB'], ['Kotak Mahindra Bank', 'KKBK']];
const FY = '2026-27';

require('../db')().then(async () => {
  const stats = { employees: 0, fields: 0 };
  for (const org of await Organization.find().select('_id')) {
    const masters = {};
    for (const k of ['department', 'designation', 'location']) masters[k] = await Master.find({ organizationId: org._id, kind: k }).select('_id').lean();
    for (const e of await Employee.find({ organizationId: org._id })) {
      const set = {};
      if (!e.currentState) set.currentState = pick(STATES);
      if (!e.panEnc) { const pan = `${letters(3)}P${letters(1)}${digits(4)}${letters(1)}`; Object.assign(set, { panEnc: encrypt(pan), panHint: pan.slice(5, 9), panIdx: blindIndex('pan', pan) }); }
      if (!e.bank?.accountHint || !e.bank?.ifsc) { const [name, code] = pick(BANKS), acc = digits(12); set.bank = { name, accountHint: acc.slice(-4), ifsc: `${code}0${digits(6)}`, accountEnc: encrypt(acc) }; }
      if (!e.statutoryInfo?.uan) set['statutoryInfo.uan'] = `10${digits(10)}`;
      if (!e.statutoryInfo?.esiNumber) set['statutoryInfo.esiNumber'] = digits(17);
      for (const [f, k] of [['departmentId', 'department'], ['designationId', 'designation'], ['locationId', 'location']]) if (!e[f] && masters[k].length) set[f] = pick(masters[k])._id;
      if (Object.keys(set).length) { await Employee.updateOne({ _id: e._id }, { $set: set }); stats.employees++; stats.fields += Object.keys(set).length; }
      await EmployeeTaxDetail.updateOne({ organizationId: org._id, employeeId: e._id, financialYear: FY }, { $setOnInsert: { employeeCode: e.employeeId, regime: pick(['new', 'old']) } }, { upsert: true });
    }
  }
  console.log('seed:random-details', stats);
  process.exit(0);
}).catch((e) => { console.error('seed:random-details failed:', e.message); process.exit(1); });
