// Phase 5: which shift an employee works on a given day, and which days are their weekly off.
// Resolution order for a day: employee's effective-dated assignment (a fixed shift, or a rotation worked out from its start date)
// -> the organization's attendance rules (the "General" default). Weekly off: employee override -> shift -> organization.
const { Shift, ShiftAssignment, ShiftRotation } = require('./models');

const ymdOf = (d) => d.toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd) + n * 864e5).toISOString().slice(0, 10);
const diffDays = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const hm2min = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
// minutes between start and end on the clock; an end at or before the start means the shift runs past midnight
const spanMinutes = (start, end) => { const d = hm2min(end) - hm2min(start); return d > 0 ? d : d + 1440; };

const snapshotOf = (s) => ({
  shiftId: s._id, code: s.code, name: s.name, kind: s.type, start: s.startTime, end: s.endTime, overnight: s.type === 'overnight', flexible: s.type === 'flexible',
  graceMinutes: s.graceMinutes, breakMinutes: s.breakMinutes, minimumWorkingHours: s.minimumWorkingHours, halfDayHours: s.halfDayHours, fullDayHours: s.workingHours,
  lateComing: s.lateComing, earlyLeaving: s.earlyLeaving,
});
const defaultShift = (rules) => ({ name: 'General', start: rules.shiftStart, end: rules.shiftEnd, overnight: hm2min(rules.shiftEnd) <= hm2min(rules.shiftStart), flexible: false });
const labelOf = (s) => (s.flexible ? `${s.name} (flexible)` : `${s.name} (${s.start}–${s.end})`);

// The shift on a rotation's calendar for one day: step number = whole periods since the start date, wrapped around the steps.
const rotationStep = (rot, ymd) => {
  const len = rot.periodLength * (rot.unit === 'weeks' ? 7 : 1);
  const n = Math.floor(diffDays(ymd, ymdOf(rot.startDate)) / len);
  return rot.steps[((n % rot.steps.length) + rot.steps.length) % rot.steps.length];
};

// Loads everything needed to resolve many employees at once (one round of queries, not one per day).
// emps: employee docs (need _id and weeklyOffOverride). to: last day that will be asked about (assignments starting later are skipped).
const loadResolver = async (ctx, emps, to) => {
  const q = { organizationId: ctx.orgId, employee: { $in: emps.map((e) => e._id) }, status: 'active' };
  if (to) q.effectiveFrom = { $lte: new Date(to) };
  const asg = await ShiftAssignment.find(q).sort({ effectiveFrom: -1 }).lean();
  const rots = new Map((await ShiftRotation.find({ organizationId: ctx.orgId, _id: { $in: asg.map((a) => a.rotation).filter(Boolean) } }).lean()).map((r) => [String(r._id), r]));
  const shiftIds = [...asg.map((a) => a.shift).filter(Boolean), ...[...rots.values()].flatMap((r) => r.steps.map((s) => s.shift))];
  const shifts = new Map((await Shift.find({ organizationId: ctx.orgId, _id: { $in: shiftIds } }).lean()).map((s) => [String(s._id), s]));
  const by = new Map();
  for (const a of asg) (by.get(String(a.employee)) || by.set(String(a.employee), []).get(String(a.employee))).push(a);
  const dflt = defaultShift(ctx.rules);
  const assignmentOn = (empId, ymd) => (by.get(String(empId)) || []).find((a) => ymdOf(a.effectiveFrom) <= ymd && (!a.effectiveTo || ymdOf(a.effectiveTo) >= ymd));
  const docOn = (a, ymd) => {
    if (a.shift) return shifts.get(String(a.shift));
    const r = rots.get(String(a.rotation));
    return r?.steps.length ? shifts.get(String(rotationStep(r, ymd).shift)) : undefined;
  };
  return {
    // -> { shift (snapshot), weeklyOff (days, or undefined = organization default), assigned, via: 'shift' | 'rotation' | undefined }
    on(emp, ymd) {
      const a = assignmentOn(emp._id, ymd), doc = a && docOn(a, ymd);
      return { shift: doc ? snapshotOf(doc) : dflt, weeklyOff: emp.weeklyOffOverride ?? doc?.weeklyOff, assigned: !!doc, via: doc ? (a.rotation ? 'rotation' : 'shift') : undefined, assignment: doc ? a : undefined };
    },
  };
};
const resolveOne = async (ctx, emp, ymd) => (await loadResolver(ctx, [emp], ymd)).on(emp, ymd);

module.exports = { ymdOf, addDays, diffDays, hm2min, spanMinutes, snapshotOf, defaultShift, labelOf, rotationStep, loadResolver, resolveOne };
