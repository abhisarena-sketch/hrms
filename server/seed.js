const bcrypt = require('bcryptjs');
const connect = require('../db');
const { Organization, Counter, User, Master, Employee, PreviousEmployment, Notification } = require('./models');
const { blindIndex, encrypt } = require('./crypto');

const DEPARTMENTS = ['Legal', 'Administration', 'Finance', 'Human Resources', 'Operations', 'IT', 'Compliance'];
const DESIGNATIONS = ['Partner', 'Senior Legal Associate', 'Legal Associate', 'HR Manager', 'Finance Executive', 'Office Administrator', 'IT Executive', 'Operations Manager'];
const LOCATIONS = ['Kolkata (HQ)', 'Mumbai', 'New Delhi', 'Bengaluru'];
const BUSINESS_UNITS = ['Corporate Advisory', 'Litigation', 'Support Services'];
const TYPES = ['Full Time', 'Contract', 'Intern', 'Part Time'];

// [first, last, gender, dept, designation, location, BU, type, manager# (1-based), joined, status, demo login]
const PEOPLE = [
  ['Rajesh', 'Iyer', 'male', 'Legal', 'Partner', 'Kolkata (HQ)', 'Corporate Advisory', 'Full Time', 0, '2012-04-02', 'active', 'admin@demohrms.com'],
  ['Priya', 'Menon', 'female', 'Human Resources', 'HR Manager', 'Kolkata (HQ)', 'Support Services', 'Full Time', 1, '2016-07-18', 'active', 'hr@demohrms.com'],
  ['Arjun', 'Banerjee', 'male', 'Operations', 'Operations Manager', 'Kolkata (HQ)', 'Support Services', 'Full Time', 1, '2015-02-09', 'active', 'manager@demohrms.com'],
  ['Ananya', 'Sharma', 'female', 'Administration', 'Office Administrator', 'Kolkata (HQ)', 'Support Services', 'Full Time', 3, '2021-06-14', 'active', 'employee@demohrms.com'],
  ['Vikram', 'Chatterjee', 'male', 'Legal', 'Senior Legal Associate', 'Kolkata (HQ)', 'Litigation', 'Full Time', 1, '2017-09-04', 'active'],
  ['Sneha', 'Kulkarni', 'female', 'Legal', 'Legal Associate', 'Mumbai', 'Corporate Advisory', 'Full Time', 5, '2020-01-20', 'active'],
  ['Rohit', 'Verma', 'male', 'Legal', 'Legal Associate', 'New Delhi', 'Litigation', 'Full Time', 5, '2021-11-01', 'active'],
  ['Meera', 'Nair', 'female', 'Finance', 'Finance Executive', 'Kolkata (HQ)', 'Support Services', 'Full Time', 3, '2018-03-12', 'active'],
  ['Karan', 'Malhotra', 'male', 'Finance', 'Finance Executive', 'New Delhi', 'Support Services', 'Full Time', 3, '2022-08-22', 'active'],
  ['Divya', 'Reddy', 'female', 'IT', 'IT Executive', 'Bengaluru', 'Support Services', 'Full Time', 3, '2019-10-07', 'active'],
  ['Sandeep', 'Gupta', 'male', 'IT', 'IT Executive', 'Kolkata (HQ)', 'Support Services', 'Contract', 3, '2023-04-17', 'active'],
  ['Pooja', 'Bhattacharya', 'female', 'Compliance', 'Senior Legal Associate', 'Kolkata (HQ)', 'Corporate Advisory', 'Full Time', 1, '2016-12-05', 'active'],
  ['Amit', 'Desai', 'male', 'Compliance', 'Legal Associate', 'Mumbai', 'Corporate Advisory', 'Full Time', 12, '2022-02-14', 'active'],
  ['Neha', 'Joshi', 'female', 'Human Resources', 'Office Administrator', 'Kolkata (HQ)', 'Support Services', 'Full Time', 2, '2026-03-02', 'probation'],
  ['Suresh', 'Pillai', 'male', 'Operations', 'Office Administrator', 'Bengaluru', 'Support Services', 'Full Time', 3, '2019-05-27', 'active'],
  ['Kavita', 'Rao', 'female', 'Legal', 'Legal Associate', 'Bengaluru', 'Litigation', 'Full Time', 5, '2026-01-12', 'probation'],
  ['Harsh', 'Agarwal', 'male', 'Administration', 'Office Administrator', 'Kolkata (HQ)', 'Support Services', 'Part Time', 3, '2020-09-21', 'active'],
  ['Ishita', 'Mukherjee', 'female', 'Legal', 'Senior Legal Associate', 'Kolkata (HQ)', 'Corporate Advisory', 'Full Time', 1, '2018-06-11', 'active'],
  ['Manish', 'Tiwari', 'male', 'Legal', 'Legal Associate', 'New Delhi', 'Litigation', 'Intern', 7, '2026-06-01', 'active'],
  ['Shreya', 'Kapoor', 'female', 'Finance', 'Finance Executive', 'Mumbai', 'Support Services', 'Full Time', 8, '2021-02-08', 'notice_period'],
];
const PREVIOUS = [
  [5, 'Khaitan & Co', 'Associate', 'Full Time', '2012-06-01', '2017-08-15', 1450000, 'Career growth', 'Kolkata'],
  [6, 'AZB & Partners', 'Junior Associate', 'Full Time', '2016-07-01', '2019-12-31', 780000, 'Relocation to Mumbai', 'Mumbai'],
  [8, 'Deloitte India', 'Analyst', 'Full Time', '2014-08-01', '2018-02-28', 620000, 'Better opportunity', 'Kolkata'],
  [10, 'Infosys', 'Systems Engineer', 'Full Time', '2016-06-01', '2019-09-15', 540000, 'Role change', 'Bengaluru'],
  [10, 'Local IT Solutions', 'Intern', 'Intern', '2015-12-01', '2016-05-31', 60000, 'Internship ended', 'Bengaluru'],
  [12, 'Cyril Amarchand Mangaldas', 'Associate', 'Full Time', '2011-07-01', '2016-11-30', 1100000, 'Career growth', 'Mumbai'],
];

// Fake-but-well-formed identifiers for demo data only (not real people's numbers)
const aadhaar = (i) => String(2 + (i % 7)) + String(100000000 + i * 7919123).slice(0, 11).padEnd(11, '3');
const pan = (i) => `ABCPD${String(1000 + i * 37).slice(0, 4)}${'FGHJKLMNPQRS'[i % 12]}`;

async function seed({ reset = false } = {}) {
  if (reset) await Promise.all([Organization, Counter, User, Master, Employee, PreviousEmployment, Notification].map((m) => m.deleteMany({})));
  if (await Organization.findOne()) return { skipped: true };

  const org = await Organization.create({ name: 'Roy Legal Consultants', code: 'RLC', country: 'India', currency: 'INR', timezone: 'Asia/Kolkata' });
  const mk = async (kind, names) => Object.fromEntries((await Master.insertMany(names.map((name) => ({ organizationId: org._id, kind, name })))).map((m) => [m.name, m._id]));
  const [dept, desg, loc, bu, typ] = [await mk('department', DEPARTMENTS), await mk('designation', DESIGNATIONS), await mk('location', LOCATIONS), await mk('businessUnit', BUSINESS_UNITS), await mk('employeeType', TYPES)];

  const emps = [];
  for (const [i, p] of PEOPLE.entries()) {
    const [first, last, gender, d, g, l, b, t, mgr, joined, status, login] = p;
    const e = new Employee({
      organizationId: org._id, employeeId: `RLC${String(i + 1).padStart(4, '0')}`, firstName: first, lastName: last, gender,
      dateOfBirth: new Date(Date.UTC(1978 + ((i * 3) % 20), (i * 5) % 12, 1 + ((i * 7) % 27))),
      officialEmail: login || `${first}.${last}@roylegal.in`.toLowerCase(), personalEmail: `${first}${last}${10 + i}@gmail.com`.toLowerCase(),
      mobile: `98${String(30000000 + i * 1234567).slice(0, 8)}`,
      dateOfJoining: new Date(joined), confirmationDate: status === 'probation' ? undefined : new Date(new Date(joined).getTime() + 180 * 864e5),
      employmentStatus: status, departmentId: dept[d], designationId: desg[g], locationId: loc[l], businessUnitId: bu[b], employeeTypeId: typ[t],
      currentAddress: `${12 + i}, ${l.replace(' (HQ)', '')} - residential area, ${l.replace(' (HQ)', '')}, India`, permanentAddress: `${l.replace(' (HQ)', '')}, India`,
      emergencyContactName: `${last} (family)`, emergencyContactRelationship: 'Family', emergencyContactPhone: `99${String(10000000 + i * 2345678).slice(0, 8)}`,
      aadhaarEnc: encrypt(aadhaar(i)), aadhaarHint: aadhaar(i).slice(-4), aadhaarIdx: blindIndex('aadhaar', aadhaar(i)), panEnc: encrypt(pan(i)), panHint: pan(i).slice(5, 9), panIdx: blindIndex('pan', pan(i)),
    });
    emps.push(e);
  }
  PEOPLE.forEach((p, i) => { if (p[8]) emps[i].reportingManagerId = emps[p[8] - 1]._id; emps[i].hrManagerId = emps[1]._id; });
  for (const e of emps) await e.save();
  await Counter.create({ _id: `employee:${org._id}`, seq: emps.length });

  const passwordHash = await bcrypt.hash(process.env.SEED_PASSWORD || 'Demo@12345', 10);
  const roles = ['super_admin', 'hr_admin', 'manager', 'employee'];
  await User.insertMany(roles.map((role, i) => ({
    organizationId: org._id, email: PEOPLE[i][11], name: `${PEOPLE[i][0]} ${PEOPLE[i][1]}`, role, passwordHash, employeeId: emps[i]._id, isPrimary: role === 'super_admin',
  })));
  await PreviousEmployment.insertMany(PREVIOUS.map(([n, employer, designation, employmentType, from, to, lastDrawnSalary, reasonForLeaving, location]) => ({
    organizationId: org._id, employee: emps[n - 1]._id, employeeCode: emps[n - 1].employeeId, employer, designation, employmentType,
    dateOfJoining: new Date(from), dateOfLeaving: new Date(to), lastDrawnSalary, reasonForLeaving, location,
  })));
  await Notification.create({ organizationId: org._id, audience: 'admins', title: 'Welcome to Roy Legal HRMS', message: 'Phase 1 (Employee Core) is live. Attendance, Leave and Payroll are coming soon.' });
  return { employees: emps.length };
}

module.exports = seed;

if (require.main === module) {
  connect().then(() => seed({ reset: process.argv.includes('--reset') })).then((r) => { console.log('seed:', r); process.exit(0); })
    .catch((e) => { console.error('seed failed:', e.message); process.exit(1); });
}
