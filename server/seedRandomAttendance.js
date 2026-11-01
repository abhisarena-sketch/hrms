// DEV ONLY: random attendance for every current employee for one month (`npm run seed:random-attendance [YYYY-MM]`, default 2026-10).
// Working days get a random outcome (mostly present, some late, half days or no punch = absent); weekly offs and holidays are left alone.
// Goes through the attendance engine (punches + refresh) so statuses and hours are derived exactly as for real punches. Days that already have a row are skipped.
const { Organization, Employee, AttendancePunch, FORMER } = require('./models');
const A = require('./attendance');

const MONTH = process.argv[2] || '2026-10';
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

require('../db')().then(async () => {
  const stats = { days: 0, present: 0, halfDay: 0, absent: 0, skipped: 0 };
  const last = new Date(Date.UTC(+MONTH.slice(0, 4), +MONTH.slice(5), 0)).getUTCDate();
  for (const org of await Organization.find().select('_id')) {
    const ctx = await A.loadCtx(org._id);
    for (const emp of await Employee.find({ organizationId: org._id, employmentStatus: { $nin: FORMER } })) {
      for (let d = 1; d <= last; d++) {
        const ymd = `${MONTH}-${String(d).padStart(2, '0')}`;
        if (ymd > ctx.today || A.ymdOf(emp.dateOfJoining) > ymd) continue;
        const { shift, weeklyOff } = await A.shiftFor(ctx, emp, ymd);
        if (A.isWeeklyOff(ctx, ymd, weeklyOff) || A.holidayName(ctx, emp, ymd)) continue;
        stats.days++;
        const roll = Math.random();
        if (roll < 0.07) { stats.absent++; continue; } // no punches: the day reads as absent
        const [att, created] = await A.rowFor(ctx, emp, ymd, 'import');
        if (!created) { stats.skipped++; continue; }
        const start = shift.start ? +shift.start.slice(0, 2) * 60 + +shift.start.slice(3) : 540;
        const half = roll < 0.13, late = roll < 0.3;
        const inMin = start + (late ? rnd(12, 45) : rnd(-20, 8));
        const outMin = inMin + (half ? rnd(4 * 60, 4 * 60 + 40) : rnd(8 * 60 + 15, 9 * 60 + 45));
        const t = A.requestedTimes(ctx, ymd, hm(inMin % 1440), hm(outMin % 1440), shift);
        for (const [type, at] of [['in', t.checkIn], ['out', t.checkOut]]) await AttendancePunch.create({ organizationId: org._id, employee: emp._id, attendance: att._id, type, at, source: 'import' });
        await A.refresh(ctx, att);
        stats[att.status === 'half_day' ? 'halfDay' : 'present']++;
      }
    }
  }
  console.log('seed:random-attendance', MONTH, stats);
  process.exit(0);
}).catch((e) => { console.error('seed:random-attendance failed:', e.message); process.exit(1); });
