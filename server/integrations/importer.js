// Phase 7: the one place imported punches become attendance. Every source (API, SQL, SFTP, CSV/Excel) ends up here.
//   ingest():    punches -> validate, drop duplicates, resolve the employee (mapping, then Employee ID), keep a trail row (ExternalPunch)
//   applyDocs(): trail rows with an employee -> AttendancePunch rows, then the existing attendance engine (attendance.refresh) recalculates the day.
// Nothing here calculates hours, lateness or status: that is attendance.js alone.
const { Employee, EmployeeMapping, ExternalPunch, Attendance, AttendancePunch, FORMER } = require('../models');
const A = require('../attendance');
const SH = require('../shifts');

const CI = { locale: 'en', strength: 2 }; // external ids match case-insensitively
const WINDOW_MS = 4 * 36e5; // a punch up to this long outside an overnight shift still belongs to it
const FUTURE_MS = 10 * 6e4;
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const lc = (s) => String(s).toLowerCase();

// The key that recognises a punch seen before: the source's own record id when it has one, otherwise source + employee + date + time.
const dedupKey = (rec, source, scope) => (rec.recordId ? `rid|${scope}|${rec.recordId}` : `k|${source}|${lc(rec.empId)}|${rec.date}|${rec.time}`);

const instant = (ctx, rec) => {
  const [h, m, s] = rec.time.split(':').map(Number);
  return new Date(+A.zonedToUtc(rec.date, `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, ctx.tz) + (s || 0) * 1000);
};

// ---------- who is this external id? ----------
// Mapping for this integration, then a mapping for all sources, then the HRMS Employee ID itself. `match`: both | mapping | employeeId.
// -> Map(lowercase external id -> Employee doc)
const resolveEmployees = async (orgId, extIds, { integration, match = 'both' } = {}) => {
  const ids = [...new Set(extIds.map(String))], out = new Map();
  if (!ids.length) return out;
  const scopes = ['all', ...(integration ? [String(integration._id)] : [])];
  if (match !== 'employeeId') {
    const maps = await EmployeeMapping.find({ organizationId: orgId, scope: { $in: scopes }, externalId: { $in: ids } }).collation(CI).lean();
    maps.sort((a, b) => (a.scope === 'all') - (b.scope === 'all')); // an integration's own mapping wins
    const emps = new Map((await Employee.find({ organizationId: orgId, _id: { $in: maps.map((m) => m.employee) } })).map((e) => [String(e._id), e]));
    for (const m of maps) if (!out.has(lc(m.externalId)) && emps.has(String(m.employee))) out.set(lc(m.externalId), emps.get(String(m.employee)));
  }
  if (match !== 'mapping') {
    const rest = ids.filter((i) => !out.has(lc(i)));
    if (rest.length) {
      const direct = await Employee.find({ organizationId: orgId, employeeId: { $in: [...new Set(rest.flatMap((i) => [i, i.toUpperCase()]))] } });
      for (const e of direct) if (!out.has(lc(e.employeeId))) out.set(lc(e.employeeId), e);
    }
  }
  return out;
};

// ---------- ingest ----------
// items: [{ ref, empId, recordId, date, time, type }] (or { ref, error } for a record the source could not read).
// opts: { integration, source, sync, match, dryRun }. Returns counts plus the details a person needs to act on.
const ingest = async (ctx, items, opts) => {
  const { integration, source, sync, dryRun } = opts, scope = integration ? String(integration._id) : source;
  const res = { read: items.length, valid: 0, imported: 0, duplicates: 0, unmapped: 0, invalid: 0, failed: 0, errors: [], invalidRows: [], unmappedIds: {}, duplicateRows: [], docs: [] };
  const bad = (ref, message) => { res.invalid++; res.invalidRows.push({ ref, message }); res.errors.push({ ref, message }); };
  const now = Date.now();

  const seen = new Set(), pending = [];
  for (const it of items) {
    if (it.error) { bad(it.ref, it.error); continue; }
    const at = instant(ctx, it);
    if (+at > now + FUTURE_MS) { bad(it.ref, 'Punch time is in the future'); continue; }
    const key = dedupKey(it, source, scope);
    if (seen.has(key)) { res.duplicates++; res.duplicateRows.push({ ref: it.ref, message: 'Repeated in this import' }); continue; }
    seen.add(key);
    pending.push({ ...it, at, key });
  }

  const known = new Map();
  for (const part of chunk(pending.map((p) => p.key), 1000)) {
    for (const d of await ExternalPunch.find({ organizationId: ctx.orgId, dedupKey: { $in: part } }).select('dedupKey status').lean()) known.set(d.dedupKey, d.status);
  }
  const people = await resolveEmployees(ctx.orgId, pending.map((p) => p.empId), { integration, match: integration?.employeeMatch || opts.match });

  const fresh = [], retry = [];
  for (const p of pending) {
    const st = known.get(p.key);
    if (st && st !== 'unmapped' && st !== 'failed') { res.duplicates++; res.duplicateRows.push({ ref: p.ref, message: 'Already imported' }); continue; }
    const emp = people.get(lc(p.empId));
    if (!emp) { res.unmapped++; res.unmappedIds[p.empId] = (res.unmappedIds[p.empId] || 0) + 1; (st ? retry : fresh).push({ p, emp: null }); continue; }
    if (FORMER.includes(emp.employmentStatus)) { bad(p.ref, 'Employee is no longer active'); continue; }
    if (A.ymdOf(emp.dateOfJoining) > p.date) { bad(p.ref, 'Punch is before the employee\'s date of joining'); continue; }
    res.valid++;
    (st ? retry : fresh).push({ p, emp });
  }
  if (dryRun) return res;

  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
  const base = (p) => clean({ organizationId: ctx.orgId, integration: integration?._id, sync: sync?._id, source, externalEmployeeId: p.empId, externalRecordId: p.recordId, date: p.date, time: p.time, at: p.at, type: p.type, dedupKey: p.key });
  const fields = ({ p, emp }) => clean(emp ? { status: 'pending', employee: emp._id } : { status: 'unmapped', error: `No employee is mapped to external ID ${p.empId}` });
  const toApply = [];
  for (const part of chunk(fresh, 500)) {
    const r = await ExternalPunch.bulkWrite(part.map((x) => ({ updateOne: { filter: { organizationId: ctx.orgId, dedupKey: x.p.key }, update: { $setOnInsert: { ...base(x.p), ...fields(x) } }, upsert: true } })), { ordered: false });
    part.forEach((x, i) => { if (r.upsertedIds && i in r.upsertedIds) { if (x.emp) toApply.push(r.upsertedIds[i]); } else { res.duplicates++; res.duplicateRows.push({ ref: x.p.ref, message: 'Already imported' }); if (!x.emp) res.unmapped--; } });
  }
  for (const part of chunk(retry, 500)) {
    await ExternalPunch.bulkWrite(part.map((x) => ({ updateOne: { filter: { organizationId: ctx.orgId, dedupKey: x.p.key }, update: { $set: clean({ ...fields(x), sync: sync?._id }), $unset: x.emp ? { error: 1 } : {} } } })), { ordered: false });
    for (const x of part) if (x.emp) { const d = await ExternalPunch.findOne({ organizationId: ctx.orgId, dedupKey: x.p.key }).select('_id').lean(); toApply.push(d._id); }
  }
  if (toApply.length) {
    const r = await applyDocs(ctx, await ExternalPunch.find({ _id: { $in: toApply } }), { source });
    res.imported += r.imported; res.duplicates += r.duplicates; res.failed += r.failed;
    for (const e of r.errors) res.errors.push(e);
  }
  return res;
};

// ---------- apply: trail rows -> punches -> attendance engine ----------
const SOURCE_OF = { api: 'api', sql: 'sql', sftp: 'sftp', import: 'import' };
const punchSource = (s) => SOURCE_OF[s] || 'import';

// The shift date an instant belongs to (an overnight shift's after-midnight punches belong to the evening it started).
// isOpen(ymd): is that day's session still open (checked in, not out), counting the punches of the batch being imported?
const shiftDate = async (ctx, emp, R, at, isOpen) => {
  const local = A.ymdIn(at, ctx.tz), prevY = A.addDays(local, -1), prev = R.on(emp, prevY).shift;
  if (!prev.overnight || prev.flexible) return local;
  const pe = +A.shiftTimes(ctx, prevY, prev).end;
  if (+at > pe + WINDOW_MS) return local;
  if (+at <= pe) return prevY;
  return (await isOpen(prevY)) ? prevY : local; // after the shift ended: only a session left open belongs to it, otherwise a new day
};

// Imported punches with no in/out marker alternate in, out, in, out... by time within the day (extra pairs become breaks in the engine).
const retype = async (att) => {
  const ps = await AttendancePunch.find({ attendance: att._id, active: true }).sort({ at: 1, createdAt: 1 });
  const changes = [];
  ps.forEach((p, i) => { const t = i % 2 ? 'out' : 'in'; if (p.typeAuto && p.type !== t) changes.push({ updateOne: { filter: { _id: p._id }, update: { $set: { type: t } } } }); });
  if (changes.length) await AttendancePunch.bulkWrite(changes);
};

const msgOf = (e) => (e?.status ? e.message : 'Could not be processed');

// docs: ExternalPunch documents (status pending or failed, with an employee). Failures are per record; one bad record never stops the rest.
const applyDocs = async (ctx, docs, { source, user } = {}) => {
  const out = { imported: 0, duplicates: 0, failed: 0, errors: [] };
  const by = new Map();
  for (const d of docs) (by.get(String(d.employee)) || by.set(String(d.employee), []).get(String(d.employee))).push(d);
  const emps = new Map((await Employee.find({ organizationId: ctx.orgId, _id: { $in: [...by.keys()] } })).map((e) => [String(e._id), e]));
  const mark = [];
  const done = (d, status, error, extra = {}) => { mark.push({ updateOne: { filter: { _id: d._id }, update: { $set: { status, ...(error ? { error } : {}), ...extra }, ...(error ? {} : { $unset: { error: 1 } }) } } }); };

  for (const group of chunk([...by.entries()], 5)) {
    await Promise.all(group.map(([empId, list]) => A.serial(empId, async () => {
      const emp = emps.get(empId);
      list.sort((a, b) => a.at - b.at);
      try {
        const R = await SH.loadResolver(ctx, [emp], A.ymdIn(list[list.length - 1].at, ctx.tz));
        const lo = new Date(+list[0].at - 864e5), hi = new Date(+list[list.length - 1].at + 864e5);
        const have = new Set((await AttendancePunch.find({ organizationId: ctx.orgId, employee: emp._id, active: true, at: { $gte: lo, $lte: hi } }).select('at').lean()).map((p) => +p.at));
        const rows = new Map(), lockedDays = new Map(), inserts = [];
        for (const d of list) {
          try {
            if (have.has(+d.at)) { out.duplicates++; done(d, 'duplicate', 'The employee already has a punch at this time'); continue; }
            const ymd = await shiftDate(ctx, emp, R, d.at, async (y) => {
              const row = rows.get(y) || (await Attendance.findOne({ organizationId: ctx.orgId, employee: emp._id, date: A.dayDate(y) }));
              let open = !!(row && row.checkIn && !row.checkOut);
              for (const x of inserts) if (x.ymd === y) open = x.d.type === 'in' || x.d.type === 'break_in' ? true : x.d.type === 'out' ? false : !open;
              return open;
            });
            if (!lockedDays.has(ymd)) lockedDays.set(ymd, await A.lockOf(ctx, ymd));
            if (lockedDays.get(ymd)) throw Object.assign(new Error(`Attendance for ${ymd} is locked`), { status: 423 });
            if (!rows.has(ymd)) rows.set(ymd, (await A.rowFor(ctx, emp, ymd, punchSource(d.source || source)))[0]);
            have.add(+d.at);
            inserts.push({ d, ymd, doc: { organizationId: ctx.orgId, employee: emp._id, attendance: rows.get(ymd)._id, type: d.type || (retypeSeed(d)), typeAuto: !d.type, at: d.at, source: punchSource(d.source || source), createdBy: user?._id } });
          } catch (e) { out.failed++; out.errors.push({ ref: `${d.externalEmployeeId} ${d.date} ${d.time}`, message: msgOf(e) }); done(d, 'failed', msgOf(e)); }
        }
        const created = inserts.length ? await AttendancePunch.insertMany(inserts.map((x) => x.doc)) : [];
        created.forEach((p, i) => { out.imported++; done(inserts[i].d, 'imported', undefined, { punch: p._id }); });
        for (const ymd of [...rows.keys()].sort()) {
          if (!inserts.some((x) => x.ymd === ymd)) continue;
          const att = rows.get(ymd);
          await retype(att);
          await A.refresh(ctx, att); // the existing engine: check-in/out, hours, breaks, late, early, status
        }
      } catch (e) { for (const d of list) if (!mark.some((m) => String(m.updateOne.filter._id) === String(d._id))) { out.failed++; out.errors.push({ ref: `${d.externalEmployeeId} ${d.date} ${d.time}`, message: msgOf(e) }); done(d, 'failed', msgOf(e)); } }
    })));
  }
  for (const part of chunk(mark, 500)) await ExternalPunch.bulkWrite(part, { ordered: false });
  return out;
};
const retypeSeed = () => 'in'; // placeholder type of an auto punch; retype() assigns the real one before the engine runs

// ---------- reprocess ----------
// Looks again at unmapped / failed trail rows (after a mapping was added or a lock lifted). filter: extra query, e.g. { externalEmployeeId }.
const reprocess = async (ctx, filter, { integrationOf, user } = {}) => {
  const docs = await ExternalPunch.find({ organizationId: ctx.orgId, status: { $in: ['unmapped', 'failed'] }, ...filter }).limit(20000);
  const out = { considered: docs.length, imported: 0, stillUnmapped: 0, failed: 0, duplicates: 0, errors: [] };
  const ready = [];
  const groups = new Map();
  for (const d of docs) (groups.get(String(d.integration || '')) || groups.set(String(d.integration || ''), []).get(String(d.integration || ''))).push(d);
  for (const [integId, group] of groups) {
    const integration = integId ? await integrationOf(integId) : null;
    const people = await resolveEmployees(ctx.orgId, group.map((d) => d.externalEmployeeId), { integration, match: integration?.employeeMatch });
    for (const d of group) {
      const emp = people.get(lc(d.externalEmployeeId));
      if (!emp) { out.stillUnmapped++; continue; }
      if (FORMER.includes(emp.employmentStatus)) { out.failed++; out.errors.push({ ref: `${d.externalEmployeeId} ${d.date} ${d.time}`, message: 'Employee is no longer active' }); await d.updateOne({ $set: { status: 'failed', error: 'Employee is no longer active', employee: emp._id } }); continue; }
      d.employee = emp._id; d.status = 'pending';
      await d.updateOne({ $set: { status: 'pending', employee: emp._id }, $unset: { error: 1 } });
      ready.push(d);
    }
  }
  if (ready.length) { const r = await applyDocs(ctx, ready, { user }); Object.assign(out, { imported: r.imported, duplicates: r.duplicates }); out.failed += r.failed; out.errors.push(...r.errors); }
  return out;
};

module.exports = { ingest, applyDocs, reprocess, resolveEmployees, dedupKey, instant };
