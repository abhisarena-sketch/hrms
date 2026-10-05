const bcrypt = require('bcryptjs');
const connect = require('../db');
const { PlatformAdmin, PlatformSession, PlatformAuditLog, Session, Organization, Counter, User, Master, Employee, EmployeeDocument, PreviousEmployment, Notification, HolidayCalendar, AttendanceCode, AttendanceConfig, LeaveType, ApprovalWorkflow, Attendance, AttendancePunch, Regularization, LeaveRecord, AttendanceRecord, LeavePolicy, LeaveRequest, LeaveBalance, LeaveTransaction, Shift, ShiftRotation, ShiftAssignment, ShiftChange, AttendanceLock, AttendanceChange } = require('./models');
const { seedDefaults } = require('./defaults');
const { blindIndex, encrypt } = require('./crypto');

const DEPARTMENTS = ['Legal', 'Administration', 'Finance', 'Human Resources', 'Operations', 'IT', 'Compliance'];
const DESIGNATIONS = ['Partner', 'Senior Legal Associate', 'Legal Associate', 'HR Manager', 'Finance Executive', 'Office Administrator', 'IT Executive', 'Operations Manager'];
const LOCATIONS = ['Kolkata (HQ)', 'Mumbai', 'New Delhi', 'Bengaluru'];
const BUSINESS_UNITS = ['Corporate Advisory', 'Litigation', 'Support Services'];
const TYPES = ['Permanent', 'Contract', 'Consultant', 'Intern', 'Temporary'];

// [first, last, gender, dept, designation, location, BU, type, manager# (1-based), joined, status, demo login]
// designation -> [department, job level]; department -> head (1-based person #); business unit -> head
const DESG = { Partner: ['Legal', 'L5'], 'Senior Legal Associate': ['Legal', 'L3'], 'Legal Associate': ['Legal', 'L2'], 'HR Manager': ['Human Resources', 'L4'], 'Finance Executive': ['Finance', 'L2'], 'Office Administrator': ['Administration', 'L1'], 'IT Executive': ['IT', 'L2'], 'Operations Manager': ['Operations', 'L4'] };
const DEPT_HEAD = { Legal: 1, 'Human Resources': 2, Operations: 3, Administration: 3, Finance: 8, IT: 10, Compliance: 12 };
const BU_HEAD = { 'Corporate Advisory': 1, Litigation: 5, 'Support Services': 3 };
const SUBDEPTS = { Legal: [['Litigation', 'LIT'], ['Corporate Advisory', 'CADV']], Finance: [['Accounts Payable', 'AP']], 'Human Resources': [['Talent Acquisition', 'TA']] };
const SUB_FOR = (dept, bu) => (dept === 'Legal' ? bu : dept === 'Finance' ? 'Accounts Payable' : dept === 'Human Resources' ? 'Talent Acquisition' : undefined);
const LOCDATA = { 'Kolkata (HQ)': ['KOL', 'Kolkata', 'West Bengal', '700001'], Mumbai: ['MUM', 'Mumbai', 'Maharashtra', '400001'], 'New Delhi': ['DEL', 'New Delhi', 'Delhi', '110001'], Bengaluru: ['BLR', 'Bengaluru', 'Karnataka', '560001'] };
const slug = (n) => n.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();
const CALENDARS = [ // [name, location, holidays: [name, date, type]]
  ['National Holidays 2026', null, [['Republic Day', '2026-01-26', 'national'], ['Independence Day', '2026-08-15', 'national'], ['Gandhi Jayanti', '2026-10-02', 'national'], ['Christmas', '2026-12-25', 'national'], ['Holi', '2026-03-04', 'optional']]],
  ['Kolkata Holidays 2026', 'Kolkata (HQ)', [['Republic Day', '2026-01-26', 'national'], ['Independence Day', '2026-08-15', 'national'], ['Gandhi Jayanti', '2026-10-02', 'national'], ['Christmas', '2026-12-25', 'national'], ['Poila Boishakh', '2026-04-15', 'regional'], ['Foundation Day', '2026-04-02', 'company']]],
  ['Mumbai Holidays 2026', 'Mumbai', [['Republic Day', '2026-01-26', 'national'], ['Independence Day', '2026-08-15', 'national'], ['Gandhi Jayanti', '2026-10-02', 'national'], ['Christmas', '2026-12-25', 'national'], ['Maharashtra Day', '2026-05-01', 'regional']]],
];

const PEOPLE = [
  ['Rajesh', 'Iyer', 'male', 'Legal', 'Partner', 'Kolkata (HQ)', 'Corporate Advisory', 'Permanent', 0, '2012-04-02', 'active', 'admin@demohrms.com'],
  ['Priya', 'Menon', 'female', 'Human Resources', 'HR Manager', 'Kolkata (HQ)', 'Support Services', 'Permanent', 1, '2016-07-18', 'active', 'hr@demohrms.com'],
  ['Arjun', 'Banerjee', 'male', 'Operations', 'Operations Manager', 'Kolkata (HQ)', 'Support Services', 'Permanent', 1, '2015-02-09', 'active', 'manager@demohrms.com'],
  ['Ananya', 'Sharma', 'female', 'Administration', 'Office Administrator', 'Kolkata (HQ)', 'Support Services', 'Permanent', 3, '2021-06-14', 'active', 'employee@demohrms.com'],
  ['Vikram', 'Chatterjee', 'male', 'Legal', 'Senior Legal Associate', 'Kolkata (HQ)', 'Litigation', 'Permanent', 1, '2017-09-04', 'active'],
  ['Sneha', 'Kulkarni', 'female', 'Legal', 'Legal Associate', 'Mumbai', 'Corporate Advisory', 'Permanent', 5, '2020-01-20', 'active'],
  ['Rohit', 'Verma', 'male', 'Legal', 'Legal Associate', 'New Delhi', 'Litigation', 'Permanent', 5, '2021-11-01', 'active'],
  ['Meera', 'Nair', 'female', 'Finance', 'Finance Executive', 'Kolkata (HQ)', 'Support Services', 'Permanent', 3, '2018-03-12', 'active'],
  ['Karan', 'Malhotra', 'male', 'Finance', 'Finance Executive', 'New Delhi', 'Support Services', 'Permanent', 3, '2022-08-22', 'active'],
  ['Divya', 'Reddy', 'female', 'IT', 'IT Executive', 'Bengaluru', 'Support Services', 'Permanent', 3, '2019-10-07', 'active'],
  ['Sandeep', 'Gupta', 'male', 'IT', 'IT Executive', 'Kolkata (HQ)', 'Support Services', 'Contract', 3, '2023-04-17', 'active'],
  ['Pooja', 'Bhattacharya', 'female', 'Compliance', 'Senior Legal Associate', 'Kolkata (HQ)', 'Corporate Advisory', 'Permanent', 1, '2016-12-05', 'active'],
  ['Amit', 'Desai', 'male', 'Compliance', 'Legal Associate', 'Mumbai', 'Corporate Advisory', 'Permanent', 12, '2022-02-14', 'active'],
  ['Neha', 'Joshi', 'female', 'Human Resources', 'Office Administrator', 'Kolkata (HQ)', 'Support Services', 'Permanent', 2, '2026-03-02', 'probation'],
  ['Suresh', 'Pillai', 'male', 'Operations', 'Office Administrator', 'Bengaluru', 'Support Services', 'Permanent', 3, '2019-05-27', 'active'],
  ['Kavita', 'Rao', 'female', 'Legal', 'Legal Associate', 'Bengaluru', 'Litigation', 'Permanent', 5, '2026-01-12', 'probation'],
  ['Harsh', 'Agarwal', 'male', 'Administration', 'Office Administrator', 'Kolkata (HQ)', 'Support Services', 'Temporary', 3, '2020-09-21', 'active'],
  ['Ishita', 'Mukherjee', 'female', 'Legal', 'Senior Legal Associate', 'Kolkata (HQ)', 'Corporate Advisory', 'Permanent', 1, '2018-06-11', 'active'],
  ['Manish', 'Tiwari', 'male', 'Legal', 'Legal Associate', 'New Delhi', 'Litigation', 'Intern', 7, '2026-06-01', 'active'],
  ['Shreya', 'Kapoor', 'female', 'Finance', 'Finance Executive', 'Mumbai', 'Support Services', 'Permanent', 8, '2021-02-08', 'notice_period'],
];
const PREVIOUS = [
  [5, 'Khaitan & Co', 'Associate', 'Permanent', '2012-06-01', '2017-08-15', 1450000, 'Career growth', 'Kolkata'],
  [6, 'AZB & Partners', 'Junior Associate', 'Permanent', '2016-07-01', '2019-12-31', 780000, 'Relocation to Mumbai', 'Mumbai'],
  [8, 'Deloitte India', 'Analyst', 'Permanent', '2014-08-01', '2018-02-28', 620000, 'Better opportunity', 'Kolkata'],
  [10, 'Infosys', 'Systems Engineer', 'Permanent', '2016-06-01', '2019-09-15', 540000, 'Role change', 'Bengaluru'],
  [10, 'Local IT Solutions', 'Intern', 'Intern', '2015-12-01', '2016-05-31', 60000, 'Internship ended', 'Bengaluru'],
  [12, 'Cyril Amarchand Mangaldas', 'Associate', 'Permanent', '2011-07-01', '2016-11-30', 1100000, 'Career growth', 'Mumbai'],
];

// Fake-but-well-formed identifiers for demo data only (not real people's numbers)
const aadhaar = (i) => String(2 + (i % 7)) + String(100000000 + i * 7919123).slice(0, 11).padEnd(11, '3');
const pan = (i) => `ABCPD${String(1000 + i * 37).slice(0, 4)}${'FGHJKLMNPQRS'[i % 12]}`;

async function seed({ reset = false, accrue = false } = {}) {
  if (reset) await Promise.all([PlatformAdmin, PlatformSession, PlatformAuditLog, Session, Organization, Counter, User, Master, Employee, PreviousEmployment, Notification, HolidayCalendar, AttendanceCode, AttendanceConfig, LeaveType, ApprovalWorkflow, EmployeeDocument, Attendance, AttendancePunch, Regularization, LeaveRecord, AttendanceRecord, Shift, ShiftRotation, ShiftAssignment, ShiftChange, AttendanceLock, AttendanceChange, LeavePolicy, LeaveRequest, LeaveBalance, LeaveTransaction].map((m) => m.deleteMany({})));
  if (await Organization.findOne()) return { skipped: true };

  const org = await Organization.create({ name: 'Roy Legal Consultants', code: 'RLC', subdomain: 'rlc', legalName: 'Roy Legal Consultants', primaryContact: 'Rajesh Iyer', primaryEmail: 'admin@demohrms.com', status: 'active', country: 'India', currency: 'INR', timezone: 'Asia/Kolkata' });
  const mk = async (kind, names, extra = () => ({})) => Object.fromEntries((await Master.insertMany(names.map((name) => ({ organizationId: org._id, kind, name, ...extra(name) })))).map((m) => [m.name, m._id]));
  const [dept, loc, bu, typ] = [await mk('department', DEPARTMENTS, (n) => ({ code: slug(n) })), await mk('location', LOCATIONS, (n) => ({ code: LOCDATA[n][0], city: LOCDATA[n][1], state: LOCDATA[n][2], pincode: LOCDATA[n][3], country: 'India', address: `${LOCDATA[n][1]} office` })),
    await mk('businessUnit', BUSINESS_UNITS, (n) => ({ code: slug(n) })), await mk('employeeType', TYPES, (n) => ({ description: `${n} employment` }))];
  await seedDefaults(org._id); // job levels, attendance codes, leave types, leave workflow
  const lvl = Object.fromEntries((await Master.find({ organizationId: org._id, kind: 'jobLevel' })).map((m) => [m.code, m._id]));
  const desg = await mk('designation', DESIGNATIONS, (n) => ({ code: slug(n), departmentId: dept[DESG[n][0]], jobLevelId: lvl[DESG[n][1]] }));
  const sub = {};
  for (const [d, subs] of Object.entries(SUBDEPTS)) for (const [name, code] of subs) sub[`${d}|${name}`] = (await Master.create({ organizationId: org._id, kind: 'subDepartment', name, code, parentId: dept[d] }))._id;
  const cals = {};
  for (const [name, l, hs] of CALENDARS) {
    cals[l || ''] = (await HolidayCalendar.create({ organizationId: org._id, name, year: 2026, locationId: l ? loc[l] : undefined, holidays: hs.map(([n, date, type]) => ({ name: n, date: new Date(date), type })) }))._id;
  }
  org.defaultHolidayCalendarId = cals['']; await org.save();

  // Shifts are defined but not assigned: until HR assigns one, everybody follows the organization's attendance rules (the "General" default).
  const rule = { lateComing: { allowedPerMonth: 3, action: 'half_day' }, earlyLeaving: { allowedPerMonth: 3, action: 'half_day' } };
  const shifts = await Shift.insertMany([
    { name: 'General Shift', code: 'GEN', type: 'fixed', startTime: '09:30', endTime: '18:30', breakMinutes: 60, workingHours: 8, minimumWorkingHours: 4, halfDayHours: 4.5, graceMinutes: 15, ...rule },
    { name: 'Evening Shift', code: 'EVE', type: 'fixed', startTime: '14:00', endTime: '22:00', breakMinutes: 30, workingHours: 7.5, minimumWorkingHours: 4, halfDayHours: 4, graceMinutes: 10, ...rule },
    { name: 'Night Shift', code: 'NIGHT', type: 'overnight', startTime: '22:00', endTime: '06:00', breakMinutes: 30, workingHours: 7.5, minimumWorkingHours: 4, halfDayHours: 4, graceMinutes: 10, ...rule },
    { name: 'Flexible Shift', code: 'FLEX', type: 'flexible', breakMinutes: 60, workingHours: 8, minimumWorkingHours: 4, halfDayHours: 4.5, graceMinutes: 0 },
  ].map((x) => ({ organizationId: org._id, ...x })));
  await ShiftRotation.create({ organizationId: org._id, name: 'Weekly Rotation', unit: 'weeks', periodLength: 1, startDate: new Date('2026-01-05'), steps: shifts.slice(0, 3).map((x) => ({ shift: x._id })) });

  const emps = [];
  for (const [i, p] of PEOPLE.entries()) {
    const [first, last, gender, d, g, l, b, t, mgr, joined, status, login] = p;
    const e = new Employee({
      organizationId: org._id, employeeId: `RLC${String(i + 1).padStart(4, '0')}`, firstName: first, lastName: last, gender,
      dateOfBirth: new Date(Date.UTC(1978 + ((i * 3) % 20), (i * 5) % 12, 1 + ((i * 7) % 27))),
      officialEmail: login || `${first}.${last}@roylegal.in`.toLowerCase(), personalEmail: `${first}${last}${10 + i}@gmail.com`.toLowerCase(),
      mobile: `98${String(30000000 + i * 1234567).slice(0, 8)}`,
      dateOfJoining: new Date(joined), confirmationDate: status === 'probation' ? undefined : new Date(new Date(joined).getTime() + 180 * 864e5),
      employmentStatus: status, departmentId: dept[d], subDepartmentId: sub[`${d}|${SUB_FOR(d, b)}`], designationId: desg[g], jobLevelId: lvl[DESG[g][1]], locationId: loc[l], businessUnitId: bu[b], employeeTypeId: typ[t], holidayCalendarId: cals[l] || cals[''],
      currentAddress: `${12 + i}, ${l.replace(' (HQ)', '')} - residential area, ${l.replace(' (HQ)', '')}, India`, permanentAddress: `${12 + i}, ${l.replace(' (HQ)', '')} - residential area, ${l.replace(' (HQ)', '')}, India`,
      nationality: 'Indian', maritalStatus: i % 2 ? 'married' : 'single', bloodGroup: ['A+', 'B+', 'O+', 'AB+'][i % 4],
      currentCity: l.replace(' (HQ)', ''), currentState: LOCDATA[l][2], currentCountry: 'India', currentPincode: LOCDATA[l][3], permanentSameAsCurrent: true,
      permanentCity: l.replace(' (HQ)', ''), permanentState: LOCDATA[l][2], permanentCountry: 'India', permanentPincode: LOCDATA[l][3],
      emergencyContacts: [{ name: `${last} (family)`, relationship: 'Family', phone: `99${String(10000000 + i * 2345678).slice(0, 8)}` }],
      aadhaarEnc: encrypt(aadhaar(i)), aadhaarHint: aadhaar(i).slice(-4), aadhaarIdx: blindIndex('aadhaar', aadhaar(i)), panEnc: encrypt(pan(i)), panHint: pan(i).slice(5, 9), panIdx: blindIndex('pan', pan(i)),
    });
    emps.push(e);
  }
  PEOPLE.forEach((p, i) => { if (p[8]) emps[i].reportingManagerId = emps[p[8] - 1]._id; emps[i].hrManagerId = emps[1]._id; });
  for (const e of emps) await e.save();
  for (const [d, n] of Object.entries(DEPT_HEAD)) await Master.updateOne({ _id: dept[d] }, { headId: emps[n - 1]._id });
  for (const [b, n] of Object.entries(BU_HEAD)) await Master.updateOne({ _id: bu[b] }, { headId: emps[n - 1]._id });
  await Counter.create({ _id: `employee:${org._id}`, seq: emps.length });

  const passwordHash = await bcrypt.hash(process.env.SEED_PASSWORD || 'Demo@12345', 10);
  await PlatformAdmin.create({ email: 'platform@workfonic.com', name: 'Platform Admin', passwordHash }); // demo only; real platform admins come from `npm run platform:admin`
  const roles = ['super_admin', 'hr_admin', 'manager', 'employee'];
  await User.insertMany(roles.map((role, i) => ({
    organizationId: org._id, email: PEOPLE[i][11], name: `${PEOPLE[i][0]} ${PEOPLE[i][1]}`, role, passwordHash, employeeId: emps[i]._id, isPrimary: role === 'super_admin',
  })));
  await PreviousEmployment.insertMany(PREVIOUS.map(([n, employer, designation, employmentType, from, to, lastDrawnSalary, reasonForLeaving, location]) => ({
    organizationId: org._id, employee: emps[n - 1]._id, employeeCode: emps[n - 1].employeeId, employer, designation, employmentType,
    dateOfJoining: new Date(from), dateOfLeaving: new Date(to), lastDrawnSalary, reasonForLeaving, location,
  })));
  // Leave policies: permanent staff, contract/other staff, and gender-specific leave. Rules left blank follow the leave type.
  const lt = Object.fromEntries((await LeaveType.find({ organizationId: org._id }).lean()).map((t) => [t.code, t._id]));
  const rules = (...codes) => codes.map((c) => ({ leaveTypeId: lt[c] }));
  await LeavePolicy.insertMany([
    { name: 'Permanent Employees', employeeTypeIds: [typ.Permanent], rules: rules('CL', 'SL', 'EL', 'PL', 'LOP') },
    { name: 'Contract & Other Staff', employeeTypeIds: [typ.Contract, typ.Consultant, typ.Intern, typ.Temporary], rules: [{ leaveTypeId: lt.CL, entitlement: 6 }, { leaveTypeId: lt.SL, entitlement: 6 }, { leaveTypeId: lt.LOP }] },
    { name: 'Maternity', gender: 'female', rules: [{ leaveTypeId: lt.ML, minServiceMonths: 6 }] },
    { name: 'Paternity', gender: 'male', rules: rules('PTL') },
  ].map((p) => ({ organizationId: org._id, ...p })));
  // Balances come from the accrual run; the demo database runs it once so people have something to apply against (tests call it themselves).
  if (accrue) await require('./leave').runAccrual(org._id, { asOf: require('./attendance').ymdIn(new Date(), org.timezone) });
  await Notification.create({ organizationId: org._id, audience: 'admins', title: 'Welcome to Roy Legal HRMS', message: 'Employee Core (profiles, documents, import/export) and organization configuration are live. Attendance, Leave and Payroll are coming soon.' });
  return { employees: emps.length };
}

module.exports = seed;

if (require.main === module) {
  connect().then(() => seed({ reset: process.argv.includes('--reset'), accrue: true })).then((r) => { console.log('seed:', r); process.exit(0); })
    .catch((e) => { console.error('seed failed:', e.message); process.exit(1); });
}
