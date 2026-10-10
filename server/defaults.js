// Starter configuration for an organization. Inserts only what is missing, so it is safe to re-run
// (`npm run seed:defaults` adds these to an existing database).
const { Master, AttendanceCode, LeaveType, LeavePolicy, Shift, ApprovalWorkflow, Organization } = require('./models');

const attendanceDefaults = (workingDays = [1, 2, 3, 4, 5]) => ({
  workingDays, weeklyOff: [0, 1, 2, 3, 4, 5, 6].filter((d) => !workingDays.includes(d)),
  shiftStart: '09:30', shiftEnd: '18:00', gracePeriodMinutes: 15,
  lateComing: { allowedPerMonth: 3, action: 'half_day' }, earlyLeaving: { allowedPerMonth: 3, action: 'half_day' },
  minimumWorkingHours: 4, halfDayHours: 4.5, fullDayHours: 8,
});

const JOB_LEVELS = [['L1', 'Entry level'], ['L2', 'Associate'], ['L3', 'Senior'], ['L4', 'Lead / Manager'], ['L5', 'Director / Partner']];
const ATTENDANCE_CODES = [['P', 'Present', 'present'], ['A', 'Absent', 'absent'], ['HD', 'Half Day', 'half_day'], ['L', 'On Leave', 'leave'], ['WO', 'Weekly Off', 'weekly_off'], ['H', 'Holiday', 'holiday']];
// [name, code, paid, entitlement, accrual, carryForward, maxCarry, encashment, approval]
const LEAVE_TYPES = [
  ['Casual Leave', 'CL', true, 12, 'monthly', false, 0, false, true],
  ['Sick Leave', 'SL', true, 12, 'yearly', false, 0, false, true],
  ['Earned Leave', 'EL', true, 18, 'monthly', true, 30, true, true],
  ['Privilege Leave', 'PL', true, 15, 'yearly', true, 15, true, true],
  ['Maternity Leave', 'ML', true, 182, 'yearly', false, 0, false, true],
  ['Paternity Leave', 'PTL', true, 15, 'yearly', false, 0, false, true],
  ['Loss of Pay', 'LOP', false, 0, 'none', false, 0, false, true],
  ['Paid Leave', 'PDL', true, 12, 'monthly', false, 0, false, true], // 1 per month
  ['Unpaid Leave', 'UPL', false, 0, 'none', false, 0, false, true],
];
// 9:30-18:30; arrival past the 15-minute grace (after 9:45) is a half day, and 3 late days in a month cost a full day's pay
const GENERAL_SHIFT = { name: 'General Shift', code: 'GEN', type: 'fixed', startTime: '09:30', endTime: '18:30', breakMinutes: 60, workingHours: 8, minimumWorkingHours: 4, halfDayHours: 4.5, graceMinutes: 15,
  lateComing: { allowedPerMonth: 0, action: 'half_day' }, earlyLeaving: { allowedPerMonth: 3, action: 'half_day' }, lateLopAfter: 3, weeklyOff: [0] };

const missing = async (Model, org, key, rows) => {
  const have = new Set((await Model.find({ organizationId: org }).select(key).lean()).map((x) => x[key]));
  return rows.filter((r) => !have.has(r[key])).map((r) => ({ ...r, organizationId: org }));
};

async function seedDefaults(org) {
  const levels = await Master.find({ organizationId: org, kind: 'jobLevel' }).select('code').lean();
  const haveLevel = new Set(levels.map((l) => l.code));
  await Master.insertMany(JOB_LEVELS.filter(([code]) => !haveLevel.has(code)).map(([code, description]) => ({ organizationId: org, kind: 'jobLevel', name: code, code, description })));
  await AttendanceCode.insertMany(await missing(AttendanceCode, org, 'code', ATTENDANCE_CODES.map(([code, name, category]) => ({ code, name, category }))));
  await LeaveType.insertMany(await missing(LeaveType, org, 'code', LEAVE_TYPES.map(([name, code, paid, annualEntitlement, accrualFrequency, carryForward, maxCarryForward, encashmentAllowed, requiresApproval]) =>
    ({ name, code, paid, annualEntitlement, accrualFrequency, carryForward, maxCarryForward, encashmentAllowed, requiresApproval }))));
  if (!(await Shift.exists({ organizationId: org, $or: [{ code: 'GEN' }, { name: 'General Shift' }] }))) await Shift.create({ organizationId: org, ...GENERAL_SHIFT });
  // No criteria = applies to every employee. Unpaid leave has no entitlement cap: it may go negative.
  if (!(await LeavePolicy.exists({ organizationId: org, name: 'Paid & Unpaid Leave' }))) {
    const lt = Object.fromEntries((await LeaveType.find({ organizationId: org, code: { $in: ['PDL', 'UPL'] } }).lean()).map((t) => [t.code, t._id]));
    await LeavePolicy.create({ organizationId: org, name: 'Paid & Unpaid Leave', description: 'Applies to all employees', rules: [{ leaveTypeId: lt.PDL }, { leaveTypeId: lt.UPL, allowNegative: true }] });
  }
  if (!(await ApprovalWorkflow.exists({ organizationId: org, requestType: 'leave' }))) {
    await ApprovalWorkflow.create({ organizationId: org, name: 'Leave approval', requestType: 'leave', levels: [{ sequence: 1, approverType: 'reporting_manager' }, { sequence: 2, approverType: 'hr_manager' }] });
  }
  if (!(await ApprovalWorkflow.exists({ organizationId: org, requestType: 'attendance_regularization' }))) {
    await ApprovalWorkflow.create({ organizationId: org, name: 'Attendance regularization approval', requestType: 'attendance_regularization', levels: [{ sequence: 1, approverType: 'reporting_manager' }, { sequence: 2, approverType: 'hr_manager' }] });
  }
  if (!(await ApprovalWorkflow.exists({ organizationId: org, requestType: 'separation' }))) {
    await ApprovalWorkflow.create({ organizationId: org, name: 'Separation approval', requestType: 'separation', levels: [{ sequence: 1, approverType: 'reporting_manager' }, { sequence: 2, approverType: 'hr_manager' }] });
  }
}

module.exports = { attendanceDefaults, seedDefaults };

if (require.main === module) {
  require('../db')().then(async () => {
    for (const o of await Organization.find().select('_id')) await seedDefaults(o._id);
    console.log('defaults added');
    process.exit(0);
  }).catch((e) => { console.error('failed:', e.message); process.exit(1); });
}
