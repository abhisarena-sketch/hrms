// `npm run migrate:modules`: gives every existing organization an entitlement row (enabled) for each module. Run BEFORE deploying
// the enforcement code, or every module is refused until it has run. Safe to repeat: existing rows are never changed.
const mongoose = require('mongoose');
const connect = require('../db');
const { Organization, OrganizationModule } = require('./models');
const { backfill } = require('./modules');

connect().then(async () => {
  await OrganizationModule.init();
  for (const o of await Organization.find().select('code').lean()) console.log(`${o.code}: ${await backfill(o._id)} module(s) added`);
  await mongoose.disconnect();
}).catch((e) => { console.error('migration failed:', e.message); process.exit(1); });
