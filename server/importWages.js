// Loads minimum-wage rules for one organization from the saralweb/minimum-wages dataset (https://github.com/saralweb/minimum-wages).
//   npm run import:wages -- <org subdomain> <state file | all> [--dry]      e.g.  npm run import:wages -- rlc delhi goa
// Re-running updates the same rules (matched on scope + effective date) and never touches rules HR created by hand.
// Imported rules start as warnings; HR can change enforcement in HR Admin > Compensation > Minimum Wage.
const zlib = require('zlib');
const BASE = 'https://raw.githubusercontent.com/saralweb/minimum-wages/master/csv/';

// Quote-aware CSV (fields may contain commas, quotes and newlines).
const parseCsv = (t) => {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0]) rows.push(row); row = []; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
};
const dmy = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s).trim()); return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : null; };

// Dataset rows -> wage rule fields. Zone/District: the district is the finer location, so it wins when present.
const toRules = (text) => {
  const [head, ...rows] = parseCsv(text), ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  const out = [];
  for (const r of rows) {
    const g = (k) => (r[ix[k]] ?? '').trim();
    const wage = parseFloat(g('Monthly_Rate')), from = dmy(g('Effective_from'));
    if (!(wage >= 0) || !from) continue;
    out.push({ state: g('State'), zone: g('District') || g('Zone'), employmentCategory: g('Class of Employment'), skillCategory: g('Category/Grade'), jobCategory: g('Designation/Skill_Set'),
      minimumWage: wage, wagePeriod: 'monthly', daysPerMonth: parseFloat(g('conversion')) || 26, effectiveFrom: from });
  }
  return out;
};

module.exports = { parseCsv, toRules, dmy };

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  const mongoose = require('mongoose');
  const connect = require('../db');
  const { Organization, WageRule } = require('./models');
  (async () => {
    const [sub, ...rest] = process.argv.slice(2);
    const dry = rest.includes('--dry'), files = rest.filter((x) => x !== '--dry');
    if (!sub || !files.length) throw new Error('Usage: npm run import:wages -- <org subdomain> <state file ...| all> [--dry]');
    await connect();
    const org = await Organization.findOne({ subdomain: sub.toLowerCase() });
    if (!org) throw new Error(`No organization with subdomain "${sub}"`);
    let names = files;
    if (files[0] === 'all') {
      const list = await (await fetch('https://api.github.com/repos/saralweb/minimum-wages/contents/csv')).json();
      names = list.map((f) => f.name.replace(/\.csv\.gz$/, ''));
    }
    for (const n of names) {
      const res = await fetch(`${BASE}${encodeURIComponent(n)}.csv.gz`);
      if (!res.ok) { console.error(`${n}: not found (${res.status})`); continue; }
      const rules = toRules(zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));
      if (!dry) {
        for (let i = 0; i < rules.length; i += 1000) {
          await WageRule.bulkWrite(rules.slice(i, i + 1000).map((r) => ({ updateOne: {
            filter: { organizationId: org._id, source: 'saralweb', state: r.state, zone: r.zone, employmentCategory: r.employmentCategory, skillCategory: r.skillCategory, jobCategory: r.jobCategory, effectiveFrom: r.effectiveFrom },
            update: { $set: { ...r, status: 'active' }, $setOnInsert: { organizationId: org._id, source: 'saralweb', enforcement: 'warning', createdByName: 'Saralweb import' } }, upsert: true } })));
        }
      }
      console.log(`${n}: ${rules.length} rules${dry ? ' (dry run)' : ''}`);
    }
    await mongoose.disconnect();
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
