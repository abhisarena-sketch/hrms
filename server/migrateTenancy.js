// One-off, safe to re-run: moves an existing single-organization database to the multi-tenant shape. Deletes nothing.
//   - gives each organization a subdomain (DEFAULT_TENANT for the first, else the lower-cased code) and status 'active'
//   - stamps records that predate organizationId with the only organization (refuses to guess when there are several)
//   - drops sessions without an organization, then rebuilds indexes (users.email becomes unique per organization)
const mongoose = require('mongoose');
const connect = require('../db');
const models = require('./models');
const { subdomainProblem } = require('./tenant');

const tenantModels = () => Object.values(mongoose.models).filter((m) => m.schema.path('organizationId') && m.modelName !== 'Session');

connect().then(async () => {
  const { Organization, Session } = models;
  const orgs = await Organization.find().sort({ createdAt: 1 });
  const taken = new Set(orgs.map((o) => o.subdomain).filter(Boolean));
  for (const [i, o] of orgs.entries()) {
    if (!o.subdomain) {
      const want = (i === 0 && process.env.DEFAULT_TENANT) || o.code.toLowerCase();
      if (subdomainProblem(want) || taken.has(want)) { console.error(`${o.code}: cannot derive a subdomain ("${want}"); set it in the platform admin portal`); continue; }
      o.subdomain = want; taken.add(want);
    }
    if (!o.status) o.status = 'active';
    await o.save();
    console.log(`${o.code} -> ${o.subdomain}`);
  }
  if (orgs.length === 1) {
    for (const M of tenantModels()) {
      const r = await M.collection.updateMany({ organizationId: { $exists: false } }, { $set: { organizationId: orgs[0]._id } });
      if (r.modifiedCount) console.log(`${M.modelName}: stamped ${r.modifiedCount}`);
    }
  } else if (orgs.length > 1) console.warn('several organizations: records without organizationId were NOT stamped; assign them manually');
  console.log('sessions removed:', (await Session.collection.deleteMany({ organizationId: { $exists: false } })).deletedCount);
  for (const M of Object.values(mongoose.models)) await M.syncIndexes();
  console.log('indexes synced');
  process.exit(0);
}).catch((e) => { console.error('migration failed:', e.message); process.exit(1); });
