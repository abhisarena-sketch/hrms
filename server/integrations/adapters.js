// Phase 7: vendor adapters. A connector never hardcodes one vendor's layout: an adapter only supplies *defaults* (table / column / field names,
// punch-type codes) and an optional `prepare` hook to reshape a raw record; the configured field names always win. Every record, from every
// source and adapter, leaves here in the same HRMS punch shape (see normalize.js). Add a vendor by adding an entry to ADAPTERS.
const N = require('./normalize');

const FIELDS = ['employeeId', 'date', 'time', 'type', 'recordId'];

const ADAPTERS = {
  generic: { label: 'Generic (map every field yourself)', defaults: { api: {}, sql: {}, sftp: {} } },
  // The presets below are starting points for the usual layouts of each product; every name can be overridden on the integration.
  essl: {
    label: 'eSSL (eTimeTracklite / Biomax)',
    defaults: {
      sql: { table: 'DeviceLogs', fields: { employeeId: 'UserId', date: 'LogDate', type: 'Direction', recordId: 'DeviceLogId' } },
      api: { fields: { employeeId: 'EmployeeCode', date: 'LogDate', type: 'PunchDirection', recordId: 'DeviceLogId' } },
      sftp: { fields: { employeeId: 'EmployeeCode', date: 'LogDate', type: 'Direction' } },
    },
  },
  zkteco: {
    label: 'ZKTeco (ZKTime / BioTime)',
    defaults: {
      sql: { table: 'CHECKINOUT', fields: { employeeId: 'USERID', date: 'CHECKTIME', type: 'CHECKTYPE' } },
      api: { fields: { employeeId: 'emp_code', date: 'punch_time', type: 'punch_state', recordId: 'id' } },
      sftp: { fields: { employeeId: 'USERID', date: 'CHECKTIME', type: 'CHECKTYPE' } },
    },
    // ZKTeco punch states: 0 check-in, 1 check-out, 2 break-out, 3 break-in, 4 / 5 overtime in / out
    typeMap: { in: ['0', 'i', 'in', 'check in', '4'], out: ['1', 'o', 'out', 'check out', '5'], break_out: ['2', 'break out'], break_in: ['3', 'break in'] },
  },
  matrix: {
    label: 'Matrix (COSEC)',
    defaults: {
      sql: { table: 'mx_attendance_log', fields: { employeeId: 'userid', date: 'edate', time: 'etime', type: 'entryexittype', recordId: 'id' } },
      api: { fields: { employeeId: 'userid', date: 'date', time: 'time', type: 'entryexittype', recordId: 'id' } },
      sftp: { fields: { employeeId: 'UserID', date: 'Date', time: 'Time', type: 'EntryExitType' } },
    },
    typeMap: { in: ['in', 'entry', '0', 'i'], out: ['out', 'exit', '1', 'o'] },
  },
};

const adapterOf = (vendor) => ADAPTERS[vendor] || ADAPTERS.generic;

// What the configuration form shows when a vendor is picked.
const catalogue = () => Object.entries(ADAPTERS).map(([id, a]) => ({ id, label: a.label, defaults: a.defaults }));

// The fields in force: the adapter's defaults, then whatever the integration sets.
const effectiveFields = (integ) => {
  const base = adapterOf(integ.vendor).defaults[integ.type]?.fields || {};
  const own = integ.config?.fields || {};
  return Object.fromEntries(FIELDS.map((f) => [f, N.text(own[f]) || base[f] || '']));
};
const effectiveConfig = (integ) => ({ ...(adapterOf(integ.vendor).defaults[integ.type] || {}), ...Object.fromEntries(Object.entries(integ.config || {}).filter(([, v]) => !N.blank(v))), fields: effectiveFields(integ) });

// One raw record -> { ref, empId, recordId, date, time, type } or { ref, error }. Never throws.
const toRecord = (integ, raw, ref, fieldsOverride) => {
  const adapter = adapterOf(integ.vendor), fields = fieldsOverride || effectiveFields(integ);
  try {
    const r = adapter.prepare ? adapter.prepare(raw) : raw;
    const empId = N.text(N.lookup(r, fields.employeeId));
    if (!empId) return { ref, error: 'Employee ID is missing' };
    if (empId.length > 64) return { ref, error: 'Employee ID is too long' };
    const w = N.when(N.lookup(r, fields.date), fields.time ? N.lookup(r, fields.time) : undefined);
    if (w.error) return { ref, error: w.error };
    const type = N.parseType(fields.type ? N.lookup(r, fields.type) : undefined, adapter.typeMap || integ.config?.typeMap);
    if (type === undefined) return { ref, error: `Punch type "${N.text(N.lookup(r, fields.type)).slice(0, 20)}" is not recognised` };
    const recordId = N.text(N.lookup(r, fields.recordId)).slice(0, 100) || undefined;
    return { ref, empId, recordId, date: w.date, time: w.time, type };
  } catch { return { ref, error: 'The record could not be read' }; }
};

module.exports = { ADAPTERS, adapterOf, catalogue, effectiveFields, effectiveConfig, toRecord, FIELDS };
