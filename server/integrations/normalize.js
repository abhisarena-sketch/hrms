// Phase 7: turning whatever an external system sends (JSON values, SQL columns, CSV/Excel/TXT cells) into one punch shape:
// { ref, empId, recordId, date: 'YYYY-MM-DD', time: 'HH:MM:SS', type: 'in' | 'out' | 'break_in' | 'break_out' | null }.
// Dates and times are the organization's local wall-clock values; the importer turns them into instants.
const ExcelJS = require('exceljs');

const pad = (n) => String(n).padStart(2, '0');
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const ymd = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && y <= 2100 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : undefined;
};
const hms = (h, m, s = 0) => (h >= 0 && h <= 23 && m >= 0 && m <= 59 && s >= 0 && s <= 59 ? `${pad(h)}:${pad(m)}:${pad(s)}` : undefined);

// A Date from a database driver or a spreadsheet carries the wall-clock value in its UTC fields.
const fromDate = (d) => (isNaN(d) ? undefined : { ymd: ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), time: hms(d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) });

// -> 'HH:MM:SS' | undefined. Accepts 09:15, 09:15:30, 9:15 PM, 0915, 091530, an Excel day fraction, or a Date.
const parseTime = (v) => {
  if (blank(v)) return undefined;
  if (v instanceof Date) return fromDate(v)?.time;
  if (typeof v === 'number') {
    if (v >= 0 && v < 1) { const secs = Math.round(v * 86400); return hms(Math.floor(secs / 3600) % 24, Math.floor(secs / 60) % 60, secs % 60); }
    v = String(v);
  }
  const s = String(v).trim();
  let m;
  if ((m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AaPp][Mm])?(?:\s*(?:Z|[+-]\d{2}:?\d{2}))?$/.exec(s))) {
    let h = +m[1];
    if (m[4]) { if (h < 1 || h > 12) return undefined; h = (h % 12) + (/p/i.test(m[4]) ? 12 : 0); }
    return hms(h, +m[2], +(m[3] || 0));
  }
  if ((m = /^(\d{2})(\d{2})(\d{2})?$/.exec(s))) return hms(+m[1], +m[2], +(m[3] || 0));
  return undefined;
};

// -> { ymd, time? } | undefined. Accepts YYYY-MM-DD, DD/MM/YYYY (day first, as in India), DD-Mon-YYYY, YYYYMMDD, Excel serials, and any of these followed by a time.
const parseDate = (v) => {
  if (blank(v)) return undefined;
  if (v instanceof Date) { const x = fromDate(v); return x?.ymd ? { ymd: x.ymd, time: x.time } : undefined; }
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) { const x = fromDate(new Date(Math.round((v - 25569) * 864e5))); return x?.ymd ? { ymd: x.ymd, time: v % 1 ? x.time : undefined } : undefined; }
    v = String(v);
  }
  const s = String(v).trim();
  let m;
  const done = (r, rest) => {
    if (!r) return undefined;
    if (!rest) return { ymd: r };
    const t = parseTime(rest.trim());
    return t ? { ymd: r, time: t } : undefined;
  };
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(.+?))?$/.exec(s))) return done(ymd(+m[1], +m[2], +m[3]), m[4]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s]+(.+?))?$/.exec(s))) return done(ymd(+m[3], +m[2], +m[1]), m[4]);
  if ((m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{4})(?:[T\s]+(.+?))?$/.exec(s))) { const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; return mo ? done(ymd(+m[3], mo, +m[1]), m[4]) : undefined; }
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return done(ymd(+m[1], +m[2], +m[3]));
  return undefined;
};

// ---------- punch type ----------
const TYPES = {
  in: ['in', 'i', 'checkin', 'check-in', 'check in', 'entry', 'ci', 'punchin', 'punch in', '0'],
  out: ['out', 'o', 'checkout', 'check-out', 'check out', 'exit', 'co', 'punchout', 'punch out', '1'],
  break_out: ['break out', 'breakout', 'break-out', 'bo', 'lunch out', '2'],
  break_in: ['break in', 'breakin', 'break-in', 'bi', 'lunch in', '3'],
};
// -> type | null (not given) | undefined (given but not understood). `typeMap` ({ in: [...], out: [...] }) replaces the defaults for the types it names.
const parseType = (v, typeMap) => {
  if (blank(v)) return null;
  const k = String(v).trim().toLowerCase();
  for (const [t, words] of Object.entries({ ...TYPES, ...typeMap })) if (words.includes(k)) return t;
  return undefined;
};

// Combines the configured date and time values (the date value may itself hold the time).
const when = (dateVal, timeVal) => {
  const d = parseDate(dateVal);
  if (!d) return { error: blank(dateVal) ? 'Punch date is missing' : 'Punch date is not a valid date' };
  const t = blank(timeVal) ? d.time : parseTime(timeVal);
  if (!t) return { error: blank(timeVal) && !d.time ? 'Punch time is missing' : 'Punch time is not a valid time' };
  return { date: d.ymd, time: t };
};

// ---------- reading fields out of a record ----------
const key = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// `spec` is a column / JSON property name: exact, then case-insensitive, then a dotted path into nested JSON ("user.code").
const lookup = (raw, spec) => {
  if (!raw || blank(spec)) return undefined;
  if (Object.hasOwn(raw, spec)) return raw[spec];
  const want = key(spec), hit = Object.keys(raw).find((k) => key(k) === want);
  if (hit !== undefined) return raw[hit];
  if (String(spec).includes('.')) return String(spec).split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), raw);
  return undefined;
};
const text = (v) => (blank(v) ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? '' : String(v).trim());

// ---------- CSV / TXT / Excel files ----------
const MAX_BYTES = 10 * 1024 * 1024, MAX_ROWS = 50000;

const splitDelimited = (src, delimiter) => {
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"' && cur === '') q = true;
    else if (c === delimiter) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
};
const detectDelimiter = (src) => {
  const first = src.split(/\r?\n/).find((l) => l.trim()) || '';
  const best = [',', '\t', '|', ';'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 1 ? best[0] : /\s/.test(first.trim()) ? ' ' : ',';
};

const isXlsx = (buf) => buf.subarray(0, 2).toString('latin1') === 'PK';
const cellValue = (v) => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date || typeof v === 'number') return v;
  if (typeof v === 'object') return cellValue(v.result ?? v.text ?? v.richText?.map((t) => t.text).join('') ?? '');
  return String(v).trim();
};

// Reads a file into { headers, rows: [{ row, cells }] } (row = the line number in the file).
// format: 'csv' | 'txt' | 'excel' | 'auto'. hasHeader=false gives the columns the names 1, 2, 3...
const readTable = async (buf, { format = 'auto', hasHeader = true, delimiter } = {}) => {
  if (!buf?.length) throw new Error('The file is empty');
  if (buf.length > MAX_BYTES) throw new Error('File must be 10 MB or smaller');
  const excel = format === 'excel' || (format === 'auto' && isXlsx(buf));
  let grid;
  if (excel) {
    if (!isXlsx(buf)) throw new Error('This is not a valid Excel (.xlsx) file');
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf); } catch { throw new Error('This is not a valid Excel (.xlsx) file'); }
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('The workbook has no sheets');
    grid = [];
    ws.eachRow({ includeEmpty: false }, (r, n) => {
      const cells = [];
      for (let c = 1; c <= ws.columnCount; c++) cells.push(cellValue(r.getCell(c).value));
      grid.push({ n, cells });
    });
  } else {
    if (isXlsx(buf)) throw new Error('This looks like an Excel file; choose the Excel format');
    const src = buf.toString('utf8').replace(/^﻿/, '');
    if (src.includes(String.fromCharCode(0))) throw new Error('This is not a text file');
    const d = delimiter === 'tab' ? '\t' : delimiter && delimiter !== 'auto' ? delimiter : detectDelimiter(src);
    const lines = d === ' ' ? src.split(/\r?\n/).map((l) => l.trim().split(/\s+/)) : splitDelimited(src, d);
    grid = lines.map((cells, i) => ({ n: i + 1, cells: cells.map((c) => c.trim()) })).filter((r) => r.cells.some((c) => c !== ''));
  }
  if (!grid.length) throw new Error('The file has no data');
  let headers, body;
  if (hasHeader) { headers = grid[0].cells.map((c) => text(c)); body = grid.slice(1); } else { headers = grid[0].cells.map((_, i) => String(i + 1)); body = grid; }
  if (body.length > MAX_ROWS) throw new Error(`At most ${MAX_ROWS} rows per file (this file has ${body.length})`);
  const rows = body.filter((r) => r.cells.some((c) => !blank(c))).map((r) => ({ row: r.n, cells: Object.fromEntries(headers.map((h, i) => [h || `col${i + 1}`, r.cells[i] ?? ''])) }));
  return { headers, rows };
};

// Which header holds which field, for a file whose columns the user did not map by hand.
const ALIASES = {
  employeeId: ['employeeid', 'empid', 'empcode', 'employeecode', 'userid', 'machineid', 'badgeno', 'badge', 'cardno', 'externalid', 'enrollno', 'acno', 'id', 'employeeno', 'empno', 'personid'],
  date: ['date', 'punchdate', 'logdate', 'attendancedate', 'datetime', 'timestamp', 'checktime', 'punchdatetime', 'logdatetime'],
  time: ['time', 'punchtime', 'logtime', 'intime'],
  type: ['type', 'punchtype', 'direction', 'inout', 'checktype', 'state', 'punchstate', 'status'],
  recordId: ['recordid', 'logid', 'externalrecordid', 'devicelogid', 'serial', 'transactionid', 'sno', 'srno'],
};
const detectColumns = (headers) => {
  const out = {};
  for (const [f, names] of Object.entries(ALIASES)) {
    for (const n of names) {
      const h = headers.find((x) => key(x) === n);
      if (h) { out[f] = h; break; }
    }
  }
  return out;
};

module.exports = { blank, parseDate, parseTime, parseType, when, lookup, text, key, readTable, detectColumns, isXlsx, MAX_BYTES, MAX_ROWS, pad };
