// Employee identity documents. HR/Admin manage them; the employee can view/download their own (unless HR marks one HR-only).
// Mounted before routes/employees.js so these paths win over its /:id routes.
const express = require('express');
const router = express.Router();
const { EmployeeDocument } = require('../models');
const { encrypt, decrypt, maskAadhaar, maskPan } = require('../crypto');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, audit, isId } = require('../lib');
const storage = require('../storage');
const { ADMIN, find, isSelf, applySensitive, checkUnique } = require('./employees').shared;

const TYPES = ['aadhaar', 'pan', 'passport', 'driving_licence', 'voter_id', 'other'];
const LABEL = { aadhaar: 'Aadhaar', pan: 'PAN', passport: 'Passport', driving_licence: 'Driving Licence', voter_id: 'Voter ID', other: 'Other' };
const NUMBER = { aadhaar: /^[2-9]\d{11}$/, pan: /^[A-Z]{5}\d{4}[A-Z]$/, other: /^[A-Za-z0-9 /-]{4,30}$/ };
const guard = [auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)), express.json({ limit: '8mb' })];

const manage = (req) => { if (!ADMIN.includes(req.role)) throw new HttpError(403, 'You do not have permission to do this'); };
// Employee + the document filter this caller is allowed to see. Managers and other employees get 403/404, never the list.
const access = async (req) => {
  const e = await find(req, req.params.id);
  const admin = ADMIN.includes(req.role);
  if (!admin && !isSelf(req, e)) throw new HttpError(403, 'You do not have permission to view this');
  return { e, scope: { organizationId: req.org, employee: e._id, ...(admin ? {} : { employeeVisible: true }) } };
};
const getDoc = async (req, scope) => {
  const d = isId(req.params.did) && (await EmployeeDocument.findOne({ ...scope, _id: req.params.did }));
  if (!d) throw new HttpError(404, 'Document not found');
  return d;
};

const mask = (d) => (!d.numberHint ? null : d.type === 'aadhaar' ? maskAadhaar(d.numberHint) : d.type === 'pan' ? maskPan(d.numberHint) : `XXXX${d.numberHint}`);
const out = (d) => ({
  id: d._id, type: d.type, typeLabel: LABEL[d.type], number: mask(d), issueDate: d.issueDate, expiryDate: d.expiryDate, notes: d.notes,
  employeeVisible: d.employeeVisible, file: d.file?.key ? { name: d.file.name, mime: d.file.mime, size: d.file.size } : null, updatedAt: d.updatedAt, createdAt: d.createdAt,
});

// Validates the request; returns what to store. `current` = existing document when updating.
const parse = (b, current) => {
  const errors = {}, data = {};
  const type = current ? current.type : b.type;
  if (!current && !TYPES.includes(type)) errors.type = 'Choose a document type';
  if (current && b.type !== undefined && b.type !== current.type) errors.type = 'Type cannot be changed; add a new document instead';
  const number = String(b.number ?? '').replace(type === 'aadhaar' ? /[\s-]/g : /^\s+|\s+$/g, '').toUpperCase();
  if (number) {
    if (!(NUMBER[type] || NUMBER.other).test(number)) errors.number = { aadhaar: 'Aadhaar must be 12 digits', pan: 'PAN format: ABCDE1234F' }[type] || 'Enter a valid document number';
    else data.number = number;
  }
  for (const k of ['issueDate', 'expiryDate']) if (b[k] !== undefined) {
    if (!b[k]) data[k] = null; else if (isNaN(new Date(b[k]))) errors[k] = 'Invalid date'; else data[k] = new Date(b[k]);
  }
  const [from, to] = [data.issueDate ?? current?.issueDate, data.expiryDate ?? current?.expiryDate];
  if (!errors.expiryDate && from && to && to < from) errors.expiryDate = 'Must be after the issue date';
  if (b.notes !== undefined) data.notes = String(b.notes).trim().slice(0, 500);
  if (b.employeeVisible !== undefined) data.employeeVisible = b.employeeVisible !== false;
  let file;
  if (b.file) {
    const buf = typeof b.file.data === 'string' ? Buffer.from(b.file.data, 'base64') : null;
    const kind = buf && buf.length && storage.sniff(buf);
    if (!buf || !buf.length) errors.file = 'The file is empty';
    else if (buf.length > storage.MAX_BYTES) errors.file = 'File must be 5 MB or smaller';
    else if (!kind) errors.file = 'Only PDF, PNG, JPG or WebP files are allowed';
    else {
      const base = String(b.file.name || 'document').replace(/\.[^.]*$/, '').replace(/[^\w -]/g, '_').trim().slice(0, 80) || 'document';
      file = { buf, name: `${base}.${kind[1]}`, mime: kind[0], size: buf.length };
    }
  }
  if (Object.keys(errors).length) throw bad(errors);
  return { type, data, file };
};
const secure = async (req, e, type, number) => {
  // Aadhaar/PAN documents keep the profile's encrypted, unique Aadhaar/PAN in step, under the same rules as Phase 1
  if (!number || !['aadhaar', 'pan'].includes(type)) return;
  await checkUnique(req, { [type]: number }, e._id);
  applySensitive(e, { [type]: number });
  await e.save();
};
const numberFields = (type, number) => (number ? { numberEnc: encrypt(number), numberHint: type === 'pan' ? number.slice(5, 9) : number.slice(-4) } : {});
const fileFields = (f, key) => ({ file: { key, name: f.name, mime: f.mime, size: f.size } });

router.get('/:id/documents', guard, async (req, res) => {
  const { scope } = await access(req);
  res.json((await EmployeeDocument.find(scope).sort({ createdAt: -1 })).map(out));
});

router.post('/:id/documents', guard, async (req, res) => {
  manage(req);
  const { e } = await access(req);
  const { type, data, file } = parse(req.body, null);
  await secure(req, e, type, data.number);
  const key = file && (await storage.put(file.buf));
  let d;
  try {
    d = await EmployeeDocument.create({ organizationId: req.org, employee: e._id, employeeCode: e.employeeId, type, ...data, number: undefined, ...numberFields(type, data.number), ...(file && fileFields(file, key)) });
  } catch (x) { await storage.del(key); throw x; }
  await audit(req, 'Document Added', { employee: e, detail: `Type: ${LABEL[type]}` });
  res.status(201).json(out(d));
});

router.put('/:id/documents/:did', guard, async (req, res) => {
  manage(req);
  const { e, scope } = await access(req);
  const d = await getDoc(req, scope);
  const { data, file } = parse(req.body, d);
  await secure(req, e, d.type, data.number);
  const { number, ...rest } = data;
  const old = d.file?.key;
  const key = file && (await storage.put(file.buf));
  Object.assign(d, rest, numberFields(d.type, number), file && fileFields(file, key));
  const fields = Object.keys(rest).concat(number ? ['number'] : []);
  try { await d.save(); } catch (x) { await storage.del(key); throw x; }
  if (file) await storage.del(old);
  if (file) await audit(req, 'Document Replaced', { employee: e, detail: `Type: ${LABEL[d.type]}` });
  if (fields.length) await audit(req, 'Document Updated', { employee: e, detail: `Type: ${LABEL[d.type]}; Fields: ${fields.join(', ')}` });
  res.json(out(d));
});

router.delete('/:id/documents/:did', guard, async (req, res) => {
  manage(req);
  const { e, scope } = await access(req);
  const d = await getDoc(req, scope);
  await d.deleteOne();
  await storage.del(d.file?.key);
  await audit(req, 'Document Deleted', { employee: e, detail: `Type: ${LABEL[d.type]}` });
  res.json({ ok: true });
});

router.get('/:id/documents/:did/file', guard, async (req, res) => {
  const { e, scope } = await access(req);
  const d = await getDoc(req, scope);
  if (!d.file?.key) throw new HttpError(404, 'No file attached');
  const buf = await storage.get(d.file.key).catch(() => { throw new HttpError(404, 'File is missing'); });
  await audit(req, 'Document Downloaded', { employee: e, detail: `Type: ${LABEL[d.type]}` });
  res.set({ 'Content-Type': d.file.mime, 'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${d.file.name}"`, 'Cache-Control': 'no-store' });
  res.send(buf);
});

// The full number is decrypted only here, for HR/Admin or the owner, rate-limited and audited without the value.
router.post('/:id/documents/:did/reveal', guard, limiters.reveal, async (req, res) => {
  const { e, scope } = await access(req);
  const d = await getDoc(req, scope);
  if (!d.numberEnc) throw new HttpError(404, 'Not on file');
  await audit(req, 'Document Number Viewed', { employee: e, detail: `Type: ${LABEL[d.type]}` });
  const plain = decrypt(d.numberEnc);
  res.json({ value: d.type === 'aadhaar' ? plain.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3') : plain });
});

module.exports = router;
