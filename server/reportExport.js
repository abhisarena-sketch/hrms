// Phase 8: report files (CSV, Excel, PDF). Rows are streamed from the reporting engine straight into the file, so a large report never sits in memory
// (Excel and CSV are written row by row; the PDF stops at PDF_MAX_ROWS and says so). The same permissions as the on-screen report apply because the
// rows come from the same engine call.
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const R = require('./reports');
const A = require('./attendance');
const { HttpError } = require('./lib');

const MIME = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };
const PDF_MAX_ROWS = 10000;
const XLSX_MAX_ROWS = 1048000;
const FILL = { P: 'FFD1FAE5', A: 'FFFEE2E2', L: 'FFDBEAFE', WO: 'FFE2E8F0', H: 'FFFEF3C7', HD: 'FFFFEDD5', WFH: 'FFE0E7FF', OD: 'FFCFFAFE', MP: 'FFFCE7F3' };

// A text cell that starts with = + - @ would be run as a formula by Excel: neutralise it.
const safe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
const cell = (r, c) => { const v = r[c.key]; return v === undefined || v === null ? '' : v; };

const drain = (out) => new Promise((resolve, reject) => { out.once('drain', resolve); out.once('error', reject); out.once('close', resolve); });
const csvLine = (vals) => vals.map((v) => { const s = String(safe(v)); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',') + '\r\n';

const csvWriter = async (out, cols) => {
  let buf = '﻿' + csvLine(cols.map((c) => c.label)), n = 0;
  const flush = async () => { const chunk = buf; buf = ''; if (!out.write(chunk)) await drain(out); };
  return {
    async row(r) { buf += csvLine(cols.map((c) => cell(r, c))); if (++n % 500 === 0) await flush(); return true; },
    async end() { await flush(); out.end(); },
  };
};

const xlsxWriter = async (out, cols, meta) => {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true });
  wb.creator = 'Roy Legal HRMS';
  const ws = wb.addWorksheet(meta.sheet || 'Report', { views: [{ state: 'frozen', ySplit: 1, xSplit: meta.freezeCols || 0 }] });
  ws.columns = cols.map((c) => ({ key: c.key, width: Math.min(Math.max((c.w || 10) + 2, String(c.label).length + 2), 40) }));
  const head = ws.addRow(cols.map((c) => c.label));
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } }; head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } }; head.alignment = { horizontal: 'center', vertical: 'middle' };
  head.commit();
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  let n = 0;
  return {
    async row(r) {
      if (n >= XLSX_MAX_ROWS) return false;
      const row = ws.addRow(cols.map((c) => safe(cell(r, c))));
      if (meta.fill) cols.forEach((c, i) => { const argb = meta.fill(c, r[c.key]); if (argb) { const x = row.getCell(i + 1); x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; x.alignment = { horizontal: 'center' }; } });
      row.commit(); n++;
      return true;
    },
    async end() {
      ws.commit();
      const info = wb.addWorksheet('Info');
      for (const l of meta.lines) info.addRow([l]).commit();
      if (n >= XLSX_MAX_ROWS) info.addRow(['Truncated at the spreadsheet row limit; use CSV for all rows.']).commit();
      info.commit();
      await wb.commit();
    },
  };
};

const pdfWriter = async (out, cols, meta) => {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24, info: { Title: meta.title, Author: 'Roy Legal HRMS' } });
  doc.pipe(out);
  const W = doc.page.width - 48, H = doc.page.height - 24, sum = cols.reduce((s, c) => s + (c.w || 10), 0);
  const xs = []; let x = 24;
  for (const c of cols) { xs.push(x); x += ((c.w || 10) / sum) * W; }
  xs.push(24 + W);
  const fs = cols.length > 30 ? 5.5 : cols.length > 14 ? 6.5 : 7.5, rowH = fs + 6;
  let y = 24, n = 0, truncated = false;
  const header = () => {
    doc.rect(24, y, W, rowH + 2).fill('#4F46E5'); doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(fs);
    cols.forEach((c, i) => doc.text(c.short || c.label, xs[i] + 2, y + 3, { width: xs[i + 1] - xs[i] - 3, height: rowH, ellipsis: true, lineBreak: false, align: c.num || c.center ? 'center' : 'left' }));
    y += rowH + 3; doc.fillColor('#000000').font('Helvetica').fontSize(fs);
  };
  doc.font('Helvetica-Bold').fontSize(13).text(meta.title, 24, y); y += 18;
  doc.font('Helvetica').fontSize(8).fillColor('#475569');
  for (const l of meta.lines) { doc.text(l, 24, y, { width: W, lineBreak: false, ellipsis: true }); y += 10; }
  y += 4; doc.fillColor('#000000'); header();
  return {
    async row(r) {
      if (n >= PDF_MAX_ROWS) { truncated = true; return false; }
      if (y + rowH > H) { doc.addPage(); y = 24; header(); }
      if (n % 2) doc.rect(24, y - 1, W, rowH).fill('#F1F5F9');
      const fill = meta.fill && ((c, v) => meta.fill(c, v));
      cols.forEach((c, i) => {
        const v = String(cell(r, c)), argb = fill && fill(c, cell(r, c));
        if (argb) doc.rect(xs[i], y - 1, xs[i + 1] - xs[i], rowH).fill('#' + argb.slice(2));
        doc.fillColor('#0F172A').text(v, xs[i] + 2, y + 1, { width: xs[i + 1] - xs[i] - 3, height: rowH, ellipsis: true, lineBreak: false, align: c.num || c.center ? 'center' : 'left' });
      });
      y += rowH; n++;
      return true;
    },
    async end() {
      if (truncated) { doc.fillColor('#B91C1C').fontSize(8).text(`Only the first ${PDF_MAX_ROWS.toLocaleString()} rows are shown. Export to Excel or CSV for the full report.`, 24, Math.min(y + 6, H), { width: W }); }
      doc.end();
      await new Promise((resolve, reject) => { out.once('finish', resolve); out.once('error', reject); });
    },
  };
};

const WRITERS = { csv: csvWriter, xlsx: xlsxWriter, pdf: pdfWriter };
const writerFor = (format, out, cols, meta) => {
  if (!WRITERS[format]) throw new HttpError(400, 'Choose Excel, CSV or PDF');
  return WRITERS[format](out, cols, meta);
};

const stamp = (env) => `Generated by ${env.user?.name || 'System'} on ${new Date().toLocaleDateString('en-GB', { timeZone: env.ctx.tz })} ${R.hm(new Date(), env.ctx.tz)} (${env.ctx.tz})`;
const periodText = (f) => (f.month ? `Month: ${f.month}` : f.year ? `Leave year: ${f.year}` : f.from && f.to ? (f.from === f.to ? `Date: ${f.from}` : `Period: ${f.from} to ${f.to}`) : f.from ? `From: ${f.from}` : f.to ? `Until: ${f.to}` : 'All dates');
const fileName = (id, f, format) => `${id}-${f.month || f.year || (f.from ? (f.to && f.to !== f.from ? `${f.from}_to_${f.to}` : f.from) : new Date().toISOString().slice(0, 10))}.${format}`;

// Writes one standard report. Returns the number of rows written.
const exportReport = async (env, d, f, query, format, out) => {
  const cols = R.pickCols(d, env, query.columns);
  const w = await writerFor(format, out, cols, { title: d.title, sheet: d.title.slice(0, 30), lines: [env.ctx.org.name, periodText(f), stamp(env)].filter(Boolean) });
  let n = 0;
  try {
    for await (const row of R.exportRows(env, d, f, query)) { if (!(await w.row(row))) break; n++; }
  } catch (e) { out.destroy(e); throw e; }
  await w.end();
  return n;
};

// The Muster Roll keeps its matrix shape: employees down, dates across, then the summary.
const SHORT = { workingDays: 'WD', present: 'P', absent: 'A', halfDay: 'HD', leave: 'L', wfh: 'WFH', onDuty: 'OD', weeklyOff: 'WO', holiday: 'H', missedPunch: 'MP', lateDays: 'Late', earlyDays: 'Early', totalHours: 'Hrs', effectiveHours: 'Eff' };
const musterColumns = (days) => [
  { key: 'code', label: 'Emp ID', w: 9 }, { key: 'name', label: 'Employee', w: 17 }, { key: 'department', label: 'Department', w: 12 }, { key: 'location', label: 'Location', w: 10 },
  ...days.map((d) => ({ key: 'd' + d.d, label: `${d.d} ${d.dow}`, short: String(d.d), w: 2.6, center: true })),
  ...R.SUMMARY_COLS.filter((c) => c.num).map((c) => ({ ...c, short: SHORT[c.key], w: 4.2 })),
];
const exportMuster = async (env, f, format, out, lock) => {
  const days = Array.from({ length: +f.to.slice(8) }, (_, i) => ({ d: i + 1, dow: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][new Date(A.addDays(f.from, i)).getUTCDay()] }));
  const cols = musterColumns(days);
  const legend = Object.entries(R.CODES).map(([s, c]) => `${c} = ${R.LABEL[s]}`).join('   ');
  const lines = [`Muster Roll - ${f.month}`, legend, lock?.locked ? `Locked by ${lock.current.lockedBy} on ${new Date(lock.current.lockedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'Not locked', stamp(env)];
  const w = await writerFor(format, out, cols, { title: `Muster Roll - ${f.month}`, sheet: 'Muster Roll', freezeCols: 2, lines, fill: (c, v) => (/^d\d+$/.test(c.key) ? FILL[v] : undefined) });
  const st = R.newState({ kind: 'muster' }), names = await R.loadNames(env.org);
  let n = 0;
  try {
    for await (const r of R.rowsOf(env, { ...R.MUSTER, kind: 'muster' }, f, st, names)) {
      const flat = { code: r.code, name: r.name, department: r.department, location: r.location, ...r.summary };
      days.forEach((d) => { flat['d' + d.d] = r.cells[d.d - 1] || ''; });
      if (!(await w.row(flat))) break; n++;
    }
  } catch (e) { out.destroy(e); throw e; }
  await w.end();
  return n;
};

module.exports = { MIME, exportReport, exportMuster, fileName, PDF_MAX_ROWS, writerFor };
