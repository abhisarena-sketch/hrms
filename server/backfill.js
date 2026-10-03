// One-off: adds blind indexes to employees saved before uniqueness checks existed. Safe to re-run.
const connect = require('../db');
const { Employee } = require('./models');
const { blindIndex, decrypt } = require('./crypto');

connect().then(async () => {
  let n = 0;
  for (const e of await Employee.find({ $or: [{ aadhaarEnc: { $exists: true }, aadhaarIdx: null }, { panEnc: { $exists: true }, panIdx: null }] })) {
    if (e.aadhaarEnc && !e.aadhaarIdx) e.aadhaarIdx = blindIndex('aadhaar', decrypt(e.aadhaarEnc));
    if (e.panEnc && !e.panIdx) e.panIdx = blindIndex('pan', decrypt(e.panEnc));
    try { await e.save(); n++; } catch (x) { console.error(`${e.employeeId}: duplicate Aadhaar/PAN, resolve manually`); }
  }
  await Employee.syncIndexes();
  console.log('backfilled', n);
  process.exit(0);
}).catch((e) => { console.error(e.message); process.exit(1); });
