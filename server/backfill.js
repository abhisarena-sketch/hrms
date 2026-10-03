// One-off, safe to re-run: adds blind indexes to employees saved before uniqueness checks existed, and migrates Phase 1/2 records to the Phase 3 shape.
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
  // Phase 3: the single emergency contact moved into the emergencyContacts list; searchText/contactText gained fields
  const legacy = Employee.collection;
  for (const d of await legacy.find({ emergencyContactName: { $exists: true }, emergencyContacts: { $in: [null, []] } }).toArray()) {
    await legacy.updateOne({ _id: d._id }, { $set: { emergencyContacts: [{ name: d.emergencyContactName, relationship: d.emergencyContactRelationship, phone: d.emergencyContactPhone || '-' }] }, $unset: { emergencyContactName: '', emergencyContactRelationship: '', emergencyContactPhone: '' } });
  }
  for (const e of await Employee.find({ contactText: null })) { await e.save(); n++; }
  await Employee.syncIndexes();
  console.log('backfilled', n);
  process.exit(0);
}).catch((e) => { console.error(e.message); process.exit(1); });
