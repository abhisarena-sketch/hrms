// Bulk employee import (Excel/CSV, validated before anything is written) and export.
// Mounted before routes/employees.js so /import and /export win over its /:id routes.
const express = require('express');
const { Readable } = require('stream');
const ExcelJS = require('exceljs');
const router = express.Router();
const { Employee, Master, Organization, Notification } = require('../models');
const { decrypt } = require('../crypto');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, allow, can, audit, PERMISSIONS } = require('../lib');
const { ADMIN, listFilter, lookups, peopleNames, nextEmployeeId, STATUSES, EMAIL, PHONE } = require('./employees').shared;

const guard = [auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)), express.json({ limit: '8mb' })];
const MAX_ROWS = 1000, MAX_BYTES = 5 * 1024 * 1024;

// ---------- CSV / sheet helpers ----------
// Cells that a spreadsheet would run as a formula get a leading apostrophe (phone-like values such as +91 98... are left alone).
const safe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && !/^\+?[\d\s-]+$/.test(v) ? `'${v}` : v ?? '');
const csv = (rows) => '﻿' + rows.map((r) => r.map((v) => { const s = String(safe(v)); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';
const sheetBuf = async (rows) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Employees');
  rows.forEach((r) => ws.addRow(r.map(safe)));
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
};

// ---------- import ----------
const HEADERS = {
  name: ['employeename', 'name', 'fullname'], officialEmail: ['officialemail', 'workemail', 'email'], personalEmail: ['personalemail'], mobile: ['mobile', 'mobilenumber', 'phone'],
  department: ['department'], designation: ['designation'], location: ['location'], businessUnit: ['businessunit'], employeeType: ['employeetype', 'type'],
  manager: ['manager', 'reportingmanager'], hrManager: ['hrmanager'], dateOfJoining: ['dateofjoining', 'joiningdate', 'doj'], status: ['employmentstatus', 'status'],
};
const HEADER_OF = Object.fromEntries(Object.entries(HEADERS).flatMap(([k, as]) => as.map((a) => [a, k])));
const LABELS = { name: 'Employee Name', officialEmail: 'Official Email', personalEmail: 'Personal Email', mobile: 'Mobile', department: 'Department', designation: 'Designation', location: 'Location', businessUnit: 'Business Unit', employeeType: 'Employee Type', manager: 'Manager', hrManager: 'HR Manager', dateOfJoining: 'Date of Joining', status: 'Employment Status' };
const REQUIRED = ['name', 'officialEmail', 'dateOfJoining'];

const cell = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') return cell(v.text ?? v.result ?? v.richText?.map((t) => t.text).join('') ?? '');
  return String(v).trim();
};
const toDate = (v) => {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v) ? undefined : v;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v) || null, y, mo, d;
  if (m) [y, mo, d] = [m[1], m[2], m[3]];
  else if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v))) [d, mo, y] = [m[1], m[2], m[3]]; // day first, as in India
  else return undefined;
  const dt = new Date(Date.UTC(+y, +mo - 1, +d));
  return dt.getUTCMonth() === +mo - 1 && dt.getUTCDate() === +d ? dt : undefined; // rejects 31/02 etc.
};

// -> { rows: [{ row, values }], ignored: [header], fileError }
const readFile = async (file, { headerOf = HEADER_OF, required = REQUIRED, labels = LABELS, noRows = 'The file has no employee rows', forbidden, maxRows = MAX_ROWS, dynamic } = {}) => {
  const buf = typeof file?.data === 'string' ? Buffer.from(file.data, 'base64') : null;
  if (!buf?.length) throw bad({ file: 'Choose a file to import' });
  if (buf.length > MAX_BYTES) throw bad({ file: 'File must be 5 MB or smaller' });
  const isXlsx = buf.subarray(0, 2).toString('latin1') === 'PK';
  if (!isXlsx && !/\.csv$/i.test(file.name || '')) throw bad({ file: 'Upload a .xlsx or .csv file' });
  const wb = new ExcelJS.Workbook();
  let ws;
  try { ws = isXlsx ? (await wb.xlsx.load(buf), wb.worksheets[0]) : await wb.csv.read(Readable.from(buf), { map: (v) => v }); } catch { throw bad({ file: 'Could not read this file. Is it a valid .xlsx or .csv?' }); }
  if (!ws || ws.rowCount < 1) throw bad({ file: 'The file has no data' });
  const head = ws.getRow(1);
  const cols = {}, extraCols = {}, ignored = [];
  for (let c = 1; c <= head.cellCount; c++) {
    const raw = String(cell(head.getCell(c).value)), key = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key) continue;
    if (/aadhaar|aadhar/.test(key) || key === 'pan' || key === 'pannumber' || key === 'pancard') throw bad({ file: 'Aadhaar and PAN cannot be imported in bulk. Remove that column; add them on each profile.' });
    if (forbidden?.test(key)) throw bad({ file: `Remove the "${raw}" column: it is never read from a file` });
    if (headerOf[key] && !cols[headerOf[key]]) cols[headerOf[key]] = c; else if (!headerOf[key] && dynamic?.(raw.trim())) extraCols[raw.trim().toUpperCase()] = c; else ignored.push(raw);
  }
  const missing = required.filter((k) => !cols[k]);
  if (missing.length) throw bad({ file: `Missing required column${missing.length > 1 ? 's' : ''}: ${missing.map((k) => labels[k]).join(', ')}` });
  const rows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const values = Object.fromEntries(Object.entries(cols).map(([k, c]) => [k, cell(ws.getRow(r).getCell(c).value)]));
    const extras = Object.fromEntries(Object.entries(extraCols).map(([k, c]) => [k, cell(ws.getRow(r).getCell(c).value)]).filter(([, v]) => v !== ""));
    if (Object.values(values).some((v) => v !== "") || Object.keys(extras).length) rows.push({ row: r, values: Object.keys(extraCols).length ? { ...values, extras } : values });
  }
  if (!rows.length) throw bad({ file: noRows });
  if (rows.length > maxRows) throw bad({ file: `At most ${maxRows} rows per import (this file has ${rows.length})` });
  return { rows, ignored };
};

// Validates every row against the real data. Nothing is written. Statuses: ok (will be created), error, duplicate.
const analyse = async (req, file) => {
  const { rows, ignored } = await readFile(file);
  const [masters, people] = await Promise.all([
    Master.find({ organizationId: req.org, kind: { $in: ['department', 'designation', 'location', 'businessUnit', 'employeeType'] } }).select('kind name active departmentId').lean(),
    Employee.find({ organizationId: req.org }).select('employeeId officialEmail firstName lastName').lean(),
  ]);
  const byKind = (kind) => new Map(masters.filter((m) => m.kind === kind).map((m) => [m.name.toLowerCase(), m]));
  const lists = { department: byKind('department'), designation: byKind('designation'), location: byKind('location'), businessUnit: byKind('businessUnit'), employeeType: byKind('employeeType') };
  const FIELD = { department: 'departmentId', designation: 'designationId', location: 'locationId', businessUnit: 'businessUnitId', employeeType: 'employeeTypeId' };
  const emailOwner = new Map(people.map((e) => [e.officialEmail, e.employeeId]));
  const person = (v) => {
    const k = v.toLowerCase();
    const hit = people.filter((p) => p.employeeId.toLowerCase() === k || p.officialEmail === k);
    const named = hit.length ? hit : people.filter((p) => `${p.firstName} ${p.lastName}`.toLowerCase() === k);
    return named.length === 1 ? named[0] : named.length > 1 ? 'ambiguous' : null;
  };
  const seen = new Map();
  const result = rows.map(({ row, values: v }) => {
    const errors = [], data = {}, dupes = [];
    const err = (field, msg) => errors.push({ field: LABELS[field], message: msg });
    // name -> first / middle / last
    const parts = String(v.name).split(/\s+/).filter(Boolean);
    if (!parts.length) err('name', 'Required'); else if (parts.length < 2) err('name', 'Enter first and last name'); else { data.firstName = parts[0]; data.lastName = parts[parts.length - 1]; if (parts.length > 2) data.middleName = parts.slice(1, -1).join(' '); }
    const email = String(v.officialEmail).toLowerCase();
    if (!email) err('officialEmail', 'Required'); else if (!EMAIL.test(email)) err('officialEmail', 'Invalid email'); else {
      data.officialEmail = email;
      if (emailOwner.has(email)) dupes.push(`Official email already belongs to ${emailOwner.get(email)}`);
      else if (seen.has(email)) dupes.push(`Same official email as row ${seen.get(email)} in this file`);
      else seen.set(email, row);
    }
    if (v.personalEmail) { const pe = String(v.personalEmail).toLowerCase(); if (EMAIL.test(pe)) data.personalEmail = pe; else err('personalEmail', 'Invalid email'); }
    if (v.mobile) { const mobile = String(v.mobile).replace(/[^\d+]/g, ''); if (PHONE.test(mobile)) data.mobile = mobile; else err('mobile', 'Enter a valid 10-digit Indian mobile number'); }
    const doj = toDate(v.dateOfJoining);
    if (!v.dateOfJoining) err('dateOfJoining', 'Required'); else if (!doj) err('dateOfJoining', 'Use YYYY-MM-DD or DD/MM/YYYY'); else data.dateOfJoining = doj;
    for (const k of Object.keys(lists)) if (v[k]) {
      let m = lists[k].get(String(v[k]).toLowerCase());
      if (k === 'designation') { // the same title can exist in several departments: the row's department decides
        const same = masters.filter((x) => x.kind === k && x.name.toLowerCase() === String(v[k]).toLowerCase());
        if (same.length > 1) {
          m = same.find((x) => data.departmentId && String(x.departmentId) === String(data.departmentId));
          if (!m) { err(k, `"${v[k]}" exists in several departments. Give a matching Department`); continue; }
        }
      }
      if (!m) err(k, `"${v[k]}" is not a configured ${LABELS[k].toLowerCase()}`); else if (!m.active) err(k, `"${v[k]}" is inactive`); else data[FIELD[k]] = m._id;
    }
    for (const [k, field] of [['manager', 'reportingManagerId'], ['hrManager', 'hrManagerId']]) if (v[k]) {
      const p = person(String(v[k]));
      if (!p) err(k, `"${v[k]}" not found. Use an existing Employee ID or official email`); else if (p === 'ambiguous') err(k, `"${v[k]}" matches several employees. Use the Employee ID`); else data[field] = p._id;
    }
    const status = String(v.status || 'active').toLowerCase().replace(/[\s-]+/g, '_');
    if (!STATUSES.includes(status)) err('status', `Use one of: ${STATUSES.join(', ')}`); else data.employmentStatus = status;
    const outcome = dupes.length ? 'duplicate' : errors.length ? 'error' : 'ok';
    return { row, status: outcome, name: String(v.name), officialEmail: String(v.officialEmail), department: v.department, designation: v.designation, location: v.location, messages: [...dupes, ...errors.map((e) => `${e.field}: ${e.message}`)], data };
  });
  const count = (s) => result.filter((r) => r.status === s).length;
  return { rows: result, ignored, summary: { total: result.length, valid: count('ok'), errors: count('error'), duplicates: count('duplicate') } };
};
const strip = (r) => { const { data, ...rest } = r; return rest; };

router.get('/import/template', guard, allow(...ADMIN), (req, res) => {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="employee-import-template.csv"' });
  res.send(csv([Object.values(LABELS), ['Asha Verma', 'asha.verma@example.com', 'asha@gmail.com', '9876543210', 'Legal', 'Legal Associate', 'Mumbai', 'Litigation', 'Permanent', 'RLC0001', 'RLC0002', '2026-09-01', 'active']]));
});

router.post('/import/validate', guard, allow(...ADMIN), async (req, res) => {
  const a = await analyse(req, req.body.file);
  res.json({ summary: a.summary, ignoredColumns: a.ignored, rows: a.rows.map(strip) });
});

// Re-validates the same file (nothing is trusted from the preview). With problem rows present it refuses unless the caller
// explicitly chose to skip them, and the response always lists exactly what was created and what was skipped.
router.post('/import', guard, allow(...ADMIN), async (req, res) => {
  const a = await analyse(req, req.body.file);
  const problems = a.summary.errors + a.summary.duplicates;
  if (problems && req.body.skipInvalid !== true) return res.status(409).json({ error: `${problems} row${problems === 1 ? '' : 's'} cannot be imported. Fix them, or choose to skip them. Nothing was imported.`, summary: a.summary, rows: a.rows.map(strip) });
  const org = await Organization.findById(req.org);
  const created = [], skipped = a.rows.filter((r) => r.status !== 'ok').map((r) => ({ row: r.row, name: r.name, officialEmail: r.officialEmail, status: r.status, messages: r.messages }));
  for (const r of a.rows.filter((x) => x.status === 'ok')) {
    try {
      const emp = await new Employee({ ...r.data, organizationId: req.org, employeeId: await nextEmployeeId(org) }).save();
      await audit(req, 'Employee Created', { employee: emp, detail: 'Source: bulk import' });
      created.push({ row: r.row, employeeId: emp.employeeId, name: r.name, officialEmail: emp.officialEmail });
    } catch (e) {
      skipped.push({ row: r.row, name: r.name, officialEmail: r.officialEmail, status: 'error', messages: [e.code === 11000 ? 'Official email was just taken by another employee' : 'Could not be saved'] });
    }
  }
  skipped.sort((x, y) => x.row - y.row);
  await audit(req, 'Employees Imported', { detail: `Created: ${created.length}; Skipped: ${skipped.length}` });
  if (created.length) await Notification.create({ organizationId: req.org, audience: 'admins', title: 'Employees imported', message: `${created.length} employee${created.length === 1 ? '' : 's'} imported${skipped.length ? `, ${skipped.length} skipped` : ''}.` });
  res.status(created.length ? 201 : 200).json({ created, skipped, summary: { ...a.summary, created: created.length, skipped: skipped.length } });
});

// ---------- export ----------
const COLUMNS = ['Employee ID', 'Name', 'Official Email', 'Personal Email', 'Mobile', 'Gender', 'Date of Joining', 'Employment Status', 'Employee Type', 'Department', 'Designation', 'Location', 'Business Unit', 'Manager', 'HR Manager'];
router.get('/export', auth, can('employeeExport'), async (req, res) => {
  const sensitive = req.query.sensitive === '1' || req.query.sensitive === 'true';
  if (sensitive) {
    if (!PERMISSIONS.sensitiveExport.includes(req.role)) throw new HttpError(403, 'You do not have permission to export Aadhaar or PAN');
    await new Promise((ok, no) => limiters.reveal(req, res, (e) => (e ? no(e) : ok())));
  }
  const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
  const filter = await listFilter(req);
  const [items, names] = await Promise.all([Employee.find(filter).sort({ employeeId: 1 }).limit(10000).lean(), lookups(req.org)]);
  const people = await peopleNames(req.org, items);
  const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
  const rows = [[...COLUMNS, ...(sensitive ? ['Aadhaar', 'PAN'] : [])], ...items.map((e) => [
    e.employeeId, [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '), e.officialEmail, e.personalEmail, e.mobile, e.gender, iso(e.dateOfJoining), e.employmentStatus,
    names.get(String(e.employeeTypeId)), names.get(String(e.departmentId)), names.get(String(e.designationId)), names.get(String(e.locationId)), names.get(String(e.businessUnitId)),
    people.get(String(e.reportingManagerId))?.name, people.get(String(e.hrManagerId))?.name,
    ...(sensitive ? [e.aadhaarEnc ? decrypt(e.aadhaarEnc) : '', e.panEnc ? decrypt(e.panEnc) : ''] : []),
  ])];
  await audit(req, 'Employee Data Exported', { detail: `Rows: ${items.length}; Format: ${format}; Sensitive: ${sensitive ? 'yes' : 'no'}` });
  res.set('Content-Disposition', `attachment; filename="employees.${format}"`);
  if (format === 'xlsx') { res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); return res.send(await sheetBuf(rows)); }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.send(csv(rows));
});

router.sheet = { readFile, toDate, csv, sheetBuf, safe, cell, MAX_ROWS }; // reused by the payroll input import
module.exports = router;
