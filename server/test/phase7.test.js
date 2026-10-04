// Phase 7: attendance integrations - API / SQL / SFTP / CSV / Excel, employee mapping, duplicate prevention, unmapped records, sync logs,
// retry, incremental sync, overnight punches, credentials, permissions and audit. Runs against the throwaway hrms_test database.
// External systems are stood in for locally: a real HTTP server for the API, and fake SQL / SFTP drivers (the code under test is everything above the driver).
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
const request = require('supertest');
const ExcelJS = require('exceljs');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const T = require('../integrations/transports');
const SYNC = require('../integrations/sync');
const { decrypt } = require('../crypto');
const { Employee, Attendance, AttendancePunch, AuditLog, AttendanceIntegration, IntegrationSync, EmployeeMapping, ExternalPunch } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };
const at = (ymd, hm) => A.zonedToUtc(ymd, hm, 'Asia/Kolkata');
const emp = (code) => Employee.findOne({ employeeId: code });
const rowOf = async (code, ymd) => Attendance.findOne({ employee: (await emp(code))._id, date: new Date(ymd) });
const countPunches = async (code) => AttendancePunch.countDocuments({ employee: (await emp(code))._id });
const b64 = (s) => Buffer.from(s).toString('base64');
const csvFile = (text, name = 'punches.csv') => ({ name, data: b64(text) });

let admin, hr, manager, employee, S;
const SECRETS = ['k-live-123', 'wrong-key-999', 'dbpass', 'sftp-pass', 'my-secret-pw'];

// ---------- fake API server ----------
let apiServer, apiPort, apiRows = [];
const apiHits = [];
const startApi = () => new Promise((resolve) => {
  apiServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    apiHits.push({ path: u.pathname, from: u.searchParams.get('from'), key: req.headers['x-api-key'], auth: req.headers.authorization });
    if (u.pathname === '/records') {
      if (req.headers['x-api-key'] !== 'k-live-123') { res.writeHead(401).end('no'); return; }
      const from = u.searchParams.get('from');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { records: apiRows.filter((r) => !from || String(r.date).slice(0, 10) >= from || !/^\d{4}/.test(String(r.date))) } }));
    } else if (u.pathname === '/basic') {
      if (req.headers.authorization !== `Basic ${Buffer.from('apiuser:my-secret-pw').toString('base64')}`) { res.writeHead(403).end('no'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([{ emp: 'RLC0004', date: '2026-03-02', time: '09:30' }]));
    } else if (u.pathname === '/redirect') res.writeHead(302, { Location: 'http://127.0.0.1:1/' }).end();
    else if (u.pathname === '/boom') res.writeHead(500).end('x');
    else if (u.pathname === '/html') res.writeHead(200).end('<html>');
    else res.writeHead(404).end();
  });
  apiServer.listen(0, '127.0.0.1', () => { apiPort = apiServer.address().port; resolve(); });
});
const apiBody = (o = {}) => ({ name: 'Gate API', type: 'api', url: `http://127.0.0.1:${apiPort}/records`, authType: 'api_key', apiKeyHeader: 'X-API-Key', dataPath: 'data.records', fromParam: 'from',
  fields: { employeeId: 'emp', date: 'date', time: 'time', type: 'dir', recordId: 'id' }, credentials: { apiKey: 'k-live-123' }, ...o });

// ---------- fake SQL drivers ----------
const sqlLog = [];
let sqlRows = [];
const filterRows = (values) => (values?.[0] && /^\d{4}-\d{2}-\d{2}$/.test(String(values[0])) ? sqlRows.filter((r) => String(r.ts).slice(0, 10) >= values[0]) : sqlRows);
const badAuth = (user) => Object.assign(new Error(`password authentication failed for user "${user}"`), { code: '28P01' });
const real = { ...T.drivers };
const fakeDrivers = () => {
  T.drivers.pg = () => ({
    types: { getTypeParser: () => (v) => v },
    Client: class { constructor(o) { this.o = o; } async connect() { if (this.o.password !== 'dbpass') throw badAuth(this.o.user); if (this.o.host === 'down.local') throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }
      async query(sql, values) { sqlLog.push({ dialect: 'pg', sql, values }); if (/missing_table/.test(sql)) throw Object.assign(new Error('relation does not exist'), { code: '42P01' }); return { rows: filterRows(values).slice(0, /LIMIT 1$/.test(sql) ? 1 : undefined) }; } async end() {} },
  });
  T.drivers.mysql = () => ({ createConnection: async (o) => { if (o.password !== 'dbpass') throw Object.assign(new Error('Access denied for user'), { code: 'ER_ACCESS_DENIED_ERROR', errno: 1045 }); return { query: async (sql, values) => { sqlLog.push({ dialect: 'mysql', sql, values, opts: o }); return [filterRows(values)]; }, end: async () => {} }; } });
  T.drivers.mssql = () => ({ VarChar: 'varchar', ConnectionPool: class { constructor(o) { this.o = o; } async connect() { if (this.o.password !== 'dbpass') throw Object.assign(new Error('Login failed for user'), { code: 'ELOGIN' }); }
    request() { const vals = []; const r = { input: (_n, _t, v) => { vals.push(v); return r; }, query: async (sql) => { sqlLog.push({ dialect: 'mssql', sql, values: vals }); return { recordset: filterRows(vals) }; } }; return r; } async close() {} } });
};
const sqlBody = (o = {}) => ({ name: 'Machine DB', type: 'sql', dialect: 'postgres', host: 'db.local', port: 5432, database: 'att', table: 'att_logs', fields: { employeeId: 'emp', date: 'ts', type: 'dir', recordId: 'id' }, credentials: { username: 'reader', password: 'dbpass' }, ...o });

// ---------- fake SFTP server ----------
let sftpFiles = {};
const sftpGets = [];
const sftpFake = () => class {
  async connect(o) { if (o.host === 'down.local') throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); if (o.password !== 'sftp-pass' && !o.privateKey) throw new Error('All configured authentication methods failed'); this.o = o; }
  async list(dir) { if (dir !== '/in') throw Object.assign(new Error('No such file'), { code: 2 }); return Object.entries(sftpFiles).map(([name, f]) => ({ type: '-', name, size: f.buf.length, modifyTime: f.mtime })); }
  async get(p) { sftpGets.push(p); return sftpFiles[p.split('/').pop()].buf; }
  async end() {}
};
const sftpBody = (o = {}) => ({ name: 'Drop folder', type: 'sftp', host: 'sftp.local', port: 22, remoteFolder: '/in', fileFormat: 'csv', filePattern: 'att_*.csv', hasHeader: true,
  fields: { employeeId: 'Code', date: 'Date', time: 'Time', type: 'InOut' }, credentials: { username: 'drop', password: 'sftp-pass' }, ...o });
const xlsxBuf = async (rows) => { const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Punches'); rows.forEach((r) => ws.addRow(r)); return Buffer.from(await wb.xlsx.writeBuffer()); };

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  await Promise.all([EmployeeMapping.init(), ExternalPunch.init(), AttendanceIntegration.init()]);
  [admin, hr, manager, employee] = [await as('admin@demohrms.com'), await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
  S = Object.fromEntries((await hr.get('/api/shifts')).body.map((s) => [s.code, s]));
  await startApi();
  fakeDrivers();
  T.drivers.sftp = sftpFake;
});
after(async () => {
  Object.assign(T.drivers, real);
  apiServer?.close();
  await mongoose.connection.dropDatabase(); await mongoose.disconnect();
});

describe('permissions', () => {
  const routes = [['get', '/api/attendance/integrations'], ['post', '/api/attendance/integrations'], ['post', '/api/attendance/integrations/test'], ['get', '/api/attendance/integration-logs'], ['get', '/api/attendance/employee-mappings'],
    ['post', '/api/attendance/employee-mappings'], ['post', '/api/attendance/employee-mappings/bulk'], ['get', '/api/attendance/unmapped-records'], ['post', '/api/attendance/unmapped-records/reprocess'], ['post', '/api/attendance/import/preview'], ['post', '/api/attendance/import'], ['get', '/api/attendance/integration-adapters']];
  test('Manager and Employee have no integration access at all; HR Admin and Super Admin do', async () => {
    for (const [m, url] of routes) {
      for (const who of [manager, employee]) assert.equal((await who[m](url).send({})).status, 403, `${m} ${url}`);
      for (const who of [hr, admin]) assert.notEqual((await who[m](url).send({})).status, 403, `${m} ${url}`);
    }
    assert.equal((await request(app).get('/api/attendance/integrations')).status, 401);
  });
  test('a Super Admin in Employee Mode is refused like an employee', async () => {
    const a = await as('admin@demohrms.com');
    const r = await a.put('/api/auth/mode').send({ mode: 'employee' });
    if (r.status === 200) assert.equal((await a.get('/api/attendance/integrations')).status, 403);
    else assert.equal(r.status, 409); // no employee profile linked to this account: nothing to switch to
  });
});

describe('API integration', () => {
  let id, failedSync;
  test('setup is validated and credentials are encrypted, never returned', async () => {
    const bad = (await hr.post('/api/attendance/integrations').send({ type: 'api', name: '', url: 'ftp://x', authType: 'api_key', fields: {} })).body.fields;
    for (const k of ['name', 'url', 'employeeId', 'date', 'apiKey']) assert.ok(bad[k], k);
    const r = ok(await hr.post('/api/attendance/integrations').send(apiBody()), 201);
    id = r.id;
    assert.equal(r.enabled, false); assert.deepEqual(r.credentials, { username: false, password: false, apiKey: true, privateKey: false, passphrase: false });
    const body = JSON.stringify([r, (await hr.get(`/api/attendance/integrations/${id}`)).body, (await hr.get('/api/attendance/integrations')).body]);
    for (const s of SECRETS) assert.equal(body.includes(s), false, `${s} leaked to the client`);
    const raw = await AttendanceIntegration.findById(id).lean();
    assert.equal(raw.credentials.includes('k-live-123'), false); assert.equal(JSON.stringify(raw.config).includes('k-live-123'), false);
    assert.equal(JSON.parse(decrypt(raw.credentials)).apiKey, 'k-live-123');
    assert.equal((await hr.post('/api/attendance/integrations').send(apiBody())).status, 409); // names are unique
    assert.ok(await AuditLog.findOne({ action: 'Integration Created' }));
  });

  test('editing keeps saved credentials unless new ones are sent', async () => {
    const r = ok(await hr.put(`/api/attendance/integrations/${id}`).send({ ...apiBody({ name: 'Gate API' }), credentials: {} }));
    assert.equal(r.credentials.apiKey, true);
    assert.equal(JSON.parse(decrypt((await AttendanceIntegration.findById(id)).credentials)).apiKey, 'k-live-123');
    ok(await hr.put(`/api/attendance/integrations/${id}`).send({ ...apiBody({ scheduleMinutes: 15 }), credentials: undefined }));
    assert.ok(await AuditLog.findOne({ action: 'Integration Updated' }));
    assert.equal((await hr.put(`/api/attendance/integrations/${id}`).send({ ...apiBody({ scheduleMinutes: 2 }) })).status, 400);
  });

  test('test connection: success, wrong key, unreachable, bad responses, saved health', async () => {
    const good = ok(await hr.post(`/api/attendance/integrations/${id}/test`).send({}));
    assert.equal(good.ok, true); assert.equal(good.health, 'connected');
    const draft = ok(await hr.post('/api/attendance/integrations/test').send({ ...apiBody({ credentials: { apiKey: 'wrong-key-999' } }) }));
    assert.deepEqual([draft.ok, draft.health], [false, 'auth_failed']); assert.equal(JSON.stringify(draft).includes('wrong-key-999'), false);
    const down = ok(await hr.post('/api/attendance/integrations/test').send({ ...apiBody({ url: 'http://127.0.0.1:1/records' }) }));
    assert.deepEqual([down.ok, down.health], [false, 'disconnected']);
    for (const [path, health] of [['boom', 'disconnected'], ['html', 'sync_failed'], ['redirect', 'sync_failed']]) {
      const r = ok(await hr.post('/api/attendance/integrations/test').send({ ...apiBody({ url: `http://127.0.0.1:${apiPort}/${path}` }) }));
      assert.deepEqual([r.ok, r.health], [false, health], path);
    }
    // a draft test of a saved integration can reuse the saved key
    assert.equal(ok(await hr.post('/api/attendance/integrations/test').send({ ...apiBody({ credentials: {} }), id })).ok, true);
    assert.equal((await hr.post('/api/attendance/integrations/test').send({ type: 'api' })).status, 400);
    assert.ok(await AuditLog.findOne({ action: 'Integration Connection Tested' }));
  });

  test('basic authentication sends the username and password', async () => {
    const r = ok(await hr.post('/api/attendance/integrations/test').send({ type: 'api', url: `http://127.0.0.1:${apiPort}/basic`, authType: 'basic', fields: { employeeId: 'emp', date: 'date', time: 'time' }, credentials: { username: 'apiuser', password: 'my-secret-pw' } }));
    assert.equal(r.ok, true);
    assert.equal(ok(await hr.post('/api/attendance/integrations/test').send({ type: 'api', url: `http://127.0.0.1:${apiPort}/basic`, authType: 'basic', fields: { employeeId: 'emp', date: 'date' }, credentials: { username: 'apiuser', password: 'nope' } })).health, 'auth_failed');
  });

  test('enable / disable; sync needs the integration to be enabled', async () => {
    assert.equal((await hr.post(`/api/attendance/integrations/${id}/sync`).send({})).status, 409);
    assert.equal(ok(await hr.post(`/api/attendance/integrations/${id}/enable`).send({})).enabled, true);
    assert.ok(await AuditLog.findOne({ action: 'Integration Enabled' }));
  });

  test('sync imports through the attendance engine; bad, unmapped and mapped records are handled separately', async () => {
    apiRows = [
      { id: 1, emp: 'RLC0004', date: '2026-03-09', time: '09:50:00', dir: 'IN' },
      { id: 2, emp: 'RLC0004', date: '2026-03-09', time: '18:05:00', dir: 'OUT' },
      { id: 3, emp: '1045', date: '2026-03-09', time: '09:40:00', dir: 'IN' },
      { id: 4, emp: '1045', date: '2026-03-09', time: '18:10:00', dir: 'OUT' },
      { id: 5, emp: 'RLC0005', date: '31/02/2026', time: '09:00', dir: 'IN' },
      { id: 6, emp: 'RLC0005', date: '2026-03-09', time: '09:00', dir: 'SIDEWAYS' },
      { id: 7, emp: '', date: '2026-03-09', time: '09:00', dir: 'IN' },
    ];
    const s = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({}));
    assert.deepEqual([s.status, s.recordsRead, s.recordsImported, s.duplicates, s.unmapped, s.errors], ['partial', 7, 2, 0, 2, 3]);
    const row = await rowOf('RLC0004', '2026-03-09');
    assert.equal(row.lateByMinutes, 20); assert.equal(row.status, 'present'); assert.equal(row.effectiveHours, 8.25); assert.equal(row.source, 'api'); // the existing engine did the maths
    assert.equal(row.checkIn.toISOString(), at('2026-03-09', '09:50').toISOString()); assert.equal(row.checkOut.toISOString(), at('2026-03-09', '18:05').toISOString());
    assert.equal(await rowOf('RLC0005', '2026-03-09'), null); // invalid records are not imported
    const log = ok(await hr.get(`/api/attendance/integration-logs/${s.id}`));
    assert.equal(log.problems.filter((p) => !/unmapped/.test(p.ref)).length, 3); assert.ok(log.problems.some((p) => /record 5/.test(p.ref) && /date/i.test(p.message)));
    const list = ok(await hr.get('/api/attendance/integrations')).items.find((x) => x.id === id);
    assert.deepEqual([list.health, list.recordsProcessed, list.recordsImported, list.errors], ['connected', 7, 2, 3]); assert.ok(list.lastSyncAt); assert.ok(list.lastSuccessAt);
  });

  test('syncing the same data again creates nothing new; the sync is incremental', async () => {
    const before = await countPunches('RLC0004');
    const s = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({}));
    assert.equal(s.recordsImported, 0); assert.equal(s.duplicates, 2); assert.equal(await countPunches('RLC0004'), before);
    assert.equal(apiHits.at(-1).from, '2026-03-06'); // asks only for what is new (cursor 9 March, three days of overlap)
    assert.equal(apiHits.filter((h) => h.path === '/records' && h.from).length >= 1, true);
  });

  test('unmapped records: shown with the reason, mapped by HR, then reprocessed into attendance', async () => {
    const list = ok(await hr.get('/api/attendance/unmapped-records'));
    assert.equal(list.total, 2); assert.deepEqual([list.items[0].externalEmployeeId, list.items[0].source, list.items[0].date], ['1045', 'api', '2026-03-09']); assert.match(list.items[0].error, /No employee is mapped/);
    assert.equal(ok(await hr.get('/api/attendance/unmapped-records?q=999')).total, 0);
    assert.equal((await hr.post('/api/attendance/unmapped-records/map').send({ externalId: '1045', employeeId: 'NOPE' })).status, 400);
    const r = ok(await hr.post('/api/attendance/unmapped-records/map').send({ externalId: '1045', employeeId: 'RLC0007' }));
    assert.equal(r.reprocessed.imported, 2); assert.equal(r.mapping.employee.code, 'RLC0007');
    const row = await rowOf('RLC0007', '2026-03-09');
    assert.equal(row.lateByMinutes, 0); assert.equal(row.status, 'present'); assert.equal(row.effectiveHours, 8.5);
    assert.equal(ok(await hr.get('/api/attendance/unmapped-records')).total, 0);
    for (const a of ['Employee Mapping Changed', 'Attendance Reprocessed']) assert.ok(await AuditLog.findOne({ action: a }), a);
    // and later syncs resolve the machine id by themselves
    apiRows.push({ id: 8, emp: '1045', date: '2026-03-10', time: '09:30:00', dir: 'IN' }, { id: 9, emp: '1045', date: '2026-03-10', time: '18:00:00', dir: 'OUT' });
    assert.equal(ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({})).recordsImported, 2);
    assert.equal((await rowOf('RLC0007', '2026-03-10')).status, 'present');
  });

  test('a failed sync keeps its error, leaves attendance alone, and can be retried', async () => {
    const punches = await AttendancePunch.countDocuments(), rows = await Attendance.countDocuments();
    ok(await hr.put(`/api/attendance/integrations/${id}`).send({ ...apiBody({ credentials: { apiKey: 'wrong-key-999' } }) }));
    apiRows.push({ id: 10, emp: 'RLC0003', date: '2026-03-11', time: '09:30:00', dir: 'IN' });
    failedSync = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({}));
    assert.equal(failedSync.status, 'failed');
    const log = ok(await hr.get(`/api/attendance/integration-logs/${failedSync.id}`));
    assert.match(log.errorMessage, /rejected the credentials/); assert.equal(log.retriable, true); assert.equal(JSON.stringify(log).includes('wrong-key-999'), false);
    assert.equal(await AttendancePunch.countDocuments(), punches); assert.equal(await Attendance.countDocuments(), rows);
    const i = ok(await hr.get(`/api/attendance/integrations/${id}`));
    assert.equal(i.health, 'auth_failed'); assert.ok(i.lastSuccessAt); assert.match(i.lastError, /credentials/);
    assert.equal((await hr.post(`/api/attendance/integration-logs/${log.id}/retry`).send({})).status, 200); // still wrong: fails again, nothing corrupted
    ok(await hr.put(`/api/attendance/integrations/${id}`).send({ ...apiBody({ credentials: { apiKey: 'k-live-123' } }) }));
    const retry = ok(await hr.post(`/api/attendance/integration-logs/${failedSync.id}/retry`).send({}));
    assert.equal(retry.status, 'partial'); assert.equal(retry.recordsImported, 1); assert.equal(retry.errors, 3); // the three bad records are still bad; the valid one now imports assert.equal(String(retry.retryOf), failedSync.id);
    assert.equal((await IntegrationSync.findById(retry.id)).trigger, 'retry');
    const fine = await IntegrationSync.create({ organizationId: (await AttendanceIntegration.findById(id)).organizationId, integration: id, integrationName: 'x', status: 'success', endedAt: new Date() });
    assert.equal((await hr.post(`/api/attendance/integration-logs/${fine._id}/retry`).send({})).status, 409); // only failed (or partly failed) syncs
    assert.equal(ok(await hr.get(`/api/attendance/integrations/${id}`)).health, 'connected');
    for (const a of ['Integration Sync Started', 'Integration Sync Completed', 'Integration Sync Failed', 'Attendance Imported']) assert.ok(await AuditLog.findOne({ action: a }), a);
  });

  test('manual sync by date range imports only that range', async () => {
    apiRows.push({ id: 11, emp: 'RLC0003', date: '2026-03-12', time: '09:30:00', dir: 'IN' }, { id: 12, emp: 'RLC0003', date: '2026-03-13', time: '09:30:00', dir: 'IN' });
    for (const bad of [{ from: '2026-03-12' }, { from: '2026-03-13', to: '2026-03-12' }, { from: '2026-03-12', to: '2999-01-01' }, { from: 'x', to: 'y' }]) assert.equal((await hr.post(`/api/attendance/integrations/${id}/sync`).send(bad)).status, 400);
    const s = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({ from: '2026-03-12', to: '2026-03-12' }));
    assert.equal(s.recordsImported, 1); assert.equal(s.from, '2026-03-12');
    assert.ok(await rowOf('RLC0003', '2026-03-12')); assert.equal(await rowOf('RLC0003', '2026-03-13'), null);
    assert.equal((await IntegrationSync.findById(s.id)).trigger, 'range');
  });

  test('the scheduler runs due integrations on its own and sets the next sync', async () => {
    ok(await hr.put(`/api/attendance/integrations/${id}`).send({ ...apiBody({ scheduleMinutes: 5 }), credentials: {} }));
    await AttendanceIntegration.updateOne({ _id: id }, { nextSyncAt: new Date(Date.now() - 1000) });
    const timer = SYNC.startSchedule(60000);
    try {
      for (let n = 0; n < 80 && !(await IntegrationSync.findOne({ integration: id, trigger: 'scheduled', endedAt: { $ne: null } })); n++) await new Promise((r) => setTimeout(r, 250));
    } finally { clearInterval(timer); }
    const s = await IntegrationSync.findOne({ integration: id, trigger: 'scheduled' });
    assert.ok(s, 'a scheduled sync ran'); assert.equal(s.startedByName, 'System');
    for (let n = 0; n < 80 && (await AttendanceIntegration.findById(id)).syncing; n++) await new Promise((r) => setTimeout(r, 250));
    const i = await AttendanceIntegration.findById(id);
    assert.ok(i.nextSyncAt > new Date(Date.now() + 4 * 6e4));
    ok(await hr.post(`/api/attendance/integrations/${id}/disable`).send({}));
    assert.ok(await AuditLog.findOne({ action: 'Integration Disabled' }));
    assert.equal((await hr.get(`/api/attendance/integrations/${id}`)).body.nextSyncAt, undefined);
  });

  test('sync logs: list, filter, and detail', async () => {
    const all = ok(await hr.get(`/api/attendance/integration-logs?integrationId=${id}`));
    assert.ok(all.total >= 6); const x = all.items.find((l) => l.status !== 'running');
    for (const k of ['integration', 'startTime', 'endTime', 'status', 'recordsRead', 'recordsImported', 'duplicates', 'errors']) assert.ok(k in x, k);
    assert.ok(ok(await hr.get(`/api/attendance/integration-logs?status=failed`)).items.every((l) => l.status === 'failed'));
    assert.equal((await hr.get('/api/attendance/integration-logs/not-an-id')).status, 404);
  });
});

describe('SQL integration', () => {
  let id;
  test('the connection is tested before saving: nothing is saved when it fails', async () => {
    const r = await hr.post('/api/attendance/integrations').send(sqlBody({ credentials: { username: 'reader', password: 'wrong' } }));
    assert.equal(r.status, 400); assert.match(r.body.fields.connection, /rejected the username or password/);
    assert.equal(JSON.stringify(r.body).includes('reader'), false); // the driver's own message (which names the user) is never passed on
    assert.equal(await AttendanceIntegration.countDocuments({ type: 'sql' }), 0);
    const down = await hr.post('/api/attendance/integrations').send(sqlBody({ host: 'down.local' }));
    assert.match(down.body.fields.connection, /Could not connect/);
    assert.ok((await hr.post('/api/attendance/integrations').send(sqlBody({ table: 'missing_table' }))).body.fields.connection.includes('table or view was not found'));
  });

  test('only plain identifiers can be used for table and column names', async () => {
    for (const patch of [{ table: 'x; DROP TABLE y' }, { table: 'a b;c' }, { table: 'logs--' }]) assert.equal((await hr.post('/api/attendance/integrations').send(sqlBody(patch))).status, 400);
    const sneaky = await hr.post('/api/attendance/integrations/test').send(sqlBody({ fields: { employeeId: 'emp"; DROP TABLE x;--', date: 'ts' } }));
    assert.equal(sneaky.body.ok, false); assert.match(sneaky.body.message, /letters, numbers and underscores/);
    assert.equal((await hr.post('/api/attendance/integrations').send(sqlBody({ dialect: 'oracle' }))).status, 400);
    assert.equal((await hr.post('/api/attendance/integrations').send(sqlBody({ host: 'bad host!' }))).status, 400);
  });

  test('saves, syncs, and keeps credentials out of logs and the client', async () => {
    sqlRows = [{ id: 1, emp: 'RLC0004', ts: '2026-03-10 09:35:00', dir: 'IN' }, { id: 2, emp: 'RLC0004', ts: '2026-03-10 17:30:00', dir: 'OUT' }, { id: 3, emp: 'RLC0005', ts: '2026-03-10 09:20:00', dir: 'IN' }, { id: 4, emp: 'ZZ9', ts: '2026-03-10 09:20:00', dir: 'IN' }];
    const r = ok(await hr.post('/api/attendance/integrations').send(sqlBody()), 201);
    id = r.id;
    assert.deepEqual(r.credentials, { username: true, password: true, apiKey: false, privateKey: false, passphrase: false });
    ok(await hr.post(`/api/attendance/integrations/${id}/enable`).send({}));
    const s = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({}));
    assert.deepEqual([s.status, s.recordsRead, s.recordsImported, s.unmapped], ['success', 4, 3, 1]);
    const q = sqlLog.filter((l) => l.dialect === 'pg').at(-1);
    assert.match(q.sql, /^SELECT "emp", "ts", "dir", "id" FROM "att_logs" ORDER BY "ts" LIMIT 100000$/); // only the configured columns; no values in the text
    const row = await rowOf('RLC0004', '2026-03-10');
    assert.equal(row.source, 'sql'); assert.equal(row.earlyByMinutes, 30); assert.equal(row.lateByMinutes, 0); assert.equal(row.status, 'half_day'); // 09:35 is within grace; 17:30 leaves 30 minutes early, and 7.92h is under the 8h full day
    const second = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({}));
    assert.equal(second.recordsImported, 0); assert.equal(second.duplicates, 3);
    const q2 = sqlLog.filter((l) => l.dialect === 'pg').at(-1);
    assert.match(q2.sql, /WHERE "ts" >= \$1 ORDER BY/); assert.deepEqual(q2.values, ['2026-03-07']); // incremental, and parameterised
    const everything = JSON.stringify([await IntegrationSync.find().lean(), await AuditLog.find().lean(), await Notification_all(), (await hr.get('/api/attendance/integrations')).body]);
    for (const secret of SECRETS) assert.equal(everything.includes(secret), false, `${secret} found in logs`);
    assert.equal(everything.includes('"reader"'), false);
  });

  test('MySQL and SQL Server get their own SQL dialect', async () => {
    sqlRows = [];
    ok(await hr.post('/api/attendance/integrations/test').send(sqlBody({ dialect: 'mysql', port: 3306, table: 'dbo.att_logs' })));
    const my = sqlLog.filter((l) => l.dialect === 'mysql').at(-1);
    assert.match(my.sql, /^SELECT `emp`, `ts`, `dir`, `id` FROM `dbo`\.`att_logs` ORDER BY `ts` LIMIT 1$/); assert.equal(my.opts.dateStrings, true);
    ok(await hr.post('/api/attendance/integrations/test').send(sqlBody({ dialect: 'mssql', port: 1433 })));
    const ms = sqlLog.filter((l) => l.dialect === 'mssql').at(-1);
    assert.match(ms.sql, /^SELECT TOP \(1\) \[emp\], \[ts\], \[dir\], \[id\] FROM \[att_logs\] ORDER BY \[ts\]$/);
    assert.equal(ok(await hr.post('/api/attendance/integrations/test').send(sqlBody({ dialect: 'mysql', credentials: { username: 'a', password: 'x' } }))).health, 'auth_failed');
    assert.equal(ok(await hr.post('/api/attendance/integrations/test').send(sqlBody({ dialect: 'mssql', credentials: { username: 'a', password: 'x' } }))).health, 'auth_failed');
  });

  test('a database that goes down fails the sync cleanly', async () => {
    ok(await hr.put(`/api/attendance/integrations/${id}`).send(sqlBody({ credentials: {} })));
    await AttendanceIntegration.updateOne({ _id: id }, { $set: { 'config.host': 'down.local' } });
    const s = ok(await hr.post(`/api/attendance/integrations/${id}/sync`).send({}));
    assert.equal(s.status, 'failed'); assert.equal(ok(await hr.get(`/api/attendance/integrations/${id}`)).health, 'disconnected');
  });
});
const Notification_all = () => require('../models').Notification.find().lean();

describe('SFTP integration', () => {
  test('connects, lists matching files, reports failures', async () => {
    sftpFiles = { 'att_20260309.csv': { buf: Buffer.from('Code,Date,Time,InOut\nRLC0013,2026-03-09,09:40,IN\nRLC0013,2026-03-09,18:20,OUT\n'), mtime: 1000 }, 'readme.txt': { buf: Buffer.from('x'), mtime: 1 } };
    const good = ok(await hr.post('/api/attendance/integrations/test').send(sftpBody()));
    assert.equal(good.ok, true); assert.match(good.message, /1 file match/);
    const wrong = ok(await hr.post('/api/attendance/integrations/test').send(sftpBody({ credentials: { username: 'drop', password: 'nope' } })));
    assert.deepEqual([wrong.ok, wrong.health], [false, 'auth_failed']);
    assert.equal(ok(await hr.post('/api/attendance/integrations/test').send(sftpBody({ host: 'down.local' }))).health, 'disconnected');
    assert.match(ok(await hr.post('/api/attendance/integrations/test').send(sftpBody({ remoteFolder: '/nope' }))).message, /remote folder was not found/);
    assert.equal((await hr.post('/api/attendance/integrations/test').send(sftpBody({ credentials: { username: 'drop' } }))).status, 400); // needs a password or key
    assert.equal(ok(await hr.post('/api/attendance/integrations/test').send(sftpBody({ credentials: { username: 'drop', privateKey: '-----BEGIN KEY-----' } }))).ok, true);
    assert.equal((await hr.post('/api/attendance/integrations/test').send(sftpBody({ fileFormat: 'pdf' }))).status, 400);
  });

  test('CSV files are imported once; files already read are not downloaded again', async () => {
    const r = ok(await hr.post('/api/attendance/integrations').send(sftpBody()), 201);
    ok(await hr.post(`/api/attendance/integrations/${r.id}/enable`).send({}));
    const s = ok(await hr.post(`/api/attendance/integrations/${r.id}/sync`).send({}));
    assert.deepEqual([s.status, s.recordsRead, s.recordsImported], ['success', 2, 2]);
    assert.equal(sftpGets.length, 1); assert.equal(sftpGets[0], '/in/att_20260309.csv');
    const row = await rowOf('RLC0013', '2026-03-09'); assert.equal(row.source, 'sftp'); assert.equal(row.lateByMinutes, 0); assert.equal(row.effectiveHours, 8.67);
    const again = ok(await hr.post(`/api/attendance/integrations/${r.id}/sync`).send({}));
    assert.equal(again.recordsRead, 0); assert.equal(sftpGets.length, 1); // incremental: nothing downloaded
    sftpFiles['att_20260310.csv'] = { buf: Buffer.from('Code,Date,Time,InOut\nRLC0013,10/03/2026,09:31,IN\n'), mtime: 2000 };
    sftpFiles['att_empty.csv'] = { buf: Buffer.from(''), mtime: 3000 };
    const third = ok(await hr.post(`/api/attendance/integrations/${r.id}/sync`).send({}));
    assert.deepEqual([third.status, third.recordsRead, third.recordsImported], ['partial', 1, 1]); // one bad file does not stop the good one
    assert.equal(third.errors, 1);
    assert.deepEqual(sftpGets.slice(1).sort(), ['/in/att_20260310.csv', '/in/att_empty.csv']);
    const log = ok(await hr.get(`/api/attendance/integration-logs/${third.id}`));
    assert.ok(log.problems.some((p) => p.ref === 'att_empty.csv' && /empty/.test(p.message)));
    await hr.post(`/api/attendance/integrations/${r.id}/sync`).send({});
    assert.equal(sftpGets.filter((p) => p.endsWith('att_empty.csv')).length, 2); // the unreadable file is tried again; the good ones are not
    assert.equal(sftpGets.filter((p) => p.endsWith('att_20260310.csv')).length, 1);
  });

  test('TXT (pipe separated, no header) and Excel files', async () => {
    sftpFiles = {
      'log_1.txt': { buf: Buffer.from('RLC0011|20260311|0945|I\nRLC0011|20260311|1805|O\n'), mtime: 5000 },
      'log_2.xlsx': { buf: await xlsxBuf([['Code', 'Date', 'Time', 'InOut'], ['RLC0002', new Date(Date.UTC(2026, 2, 11)), 0.40625, 'IN'], ['RLC0002', new Date(Date.UTC(2026, 2, 11)), '18:00', 'OUT']]), mtime: 6000 },
    };
    const txt = ok(await hr.post('/api/attendance/integrations').send(sftpBody({ name: 'Txt drop', fileFormat: 'txt', filePattern: 'log_*.txt', hasHeader: false, delimiter: '|', fields: { employeeId: '1', date: '2', time: '3', type: '4' } })), 201);
    ok(await hr.post(`/api/attendance/integrations/${txt.id}/enable`).send({}));
    const t = ok(await hr.post(`/api/attendance/integrations/${txt.id}/sync`).send({}));
    assert.deepEqual([t.status, t.recordsImported], ['success', 2]);
    const r1 = await rowOf('RLC0011', '2026-03-11'); assert.equal(r1.lateByMinutes, 0); assert.equal(r1.effectiveHours, 8.33);
    const xl = ok(await hr.post('/api/attendance/integrations').send(sftpBody({ name: 'Excel drop', fileFormat: 'excel', filePattern: '*.xlsx' })), 201);
    ok(await hr.post(`/api/attendance/integrations/${xl.id}/enable`).send({}));
    const x = ok(await hr.post(`/api/attendance/integrations/${xl.id}/sync`).send({}));
    assert.deepEqual([x.status, x.recordsImported], ['success', 2]);
    const r2 = await rowOf('RLC0002', '2026-03-11'); assert.equal(r2.checkIn.toISOString(), at('2026-03-11', '09:45').toISOString()); assert.equal(r2.effectiveHours, 8.25);
  });

  test('against a real SFTP server: files are listed and read, and bad credentials, a closed port, a missing folder and a wrong host key are told apart', async () => {
    const { Server, utils } = require('ssh2');
    const path = require('path');
    const { STATUS_CODE } = utils.sftp;
    const files = { 'att_1.csv': Buffer.from('Code,Date,Time,InOut' + String.fromCharCode(10) + 'RLC0004,2026-03-09,09:30,IN' + String.fromCharCode(10)) };
    const key = utils.generateKeyPairSync('ed25519');
    const srv = new Server({ hostKeys: [key.private] }, (client) => {
      client.on('authentication', (ctx) => (ctx.method === 'password' && ctx.username === 'u' && ctx.password === 'p' ? ctx.accept() : ctx.reject(['password'])));
      client.on('error', () => {});
      client.on('ready', () => client.on('session', (accept) => accept().on('sftp', (acc) => {
        const sftp = acc(), handles = new Map();
        let n = 0;
        const attrs = (f) => ({ mode: 0o100644, uid: 0, gid: 0, size: f.length, atime: 1, mtime: 1000 });
        sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: p, longname: p, attrs: {} }]));
        sftp.on('STAT', (id, p) => { const f = files[path.basename(p)]; if (p === '/in') return sftp.attrs(id, { mode: 0o040755, size: 0, uid: 0, gid: 0, atime: 1, mtime: 1 }); return f ? sftp.attrs(id, attrs(f)) : sftp.status(id, STATUS_CODE.NO_SUCH_FILE); });
        sftp.on('LSTAT', (id, p) => sftp.emit('STAT', id, p));
        sftp.on('OPENDIR', (id, p) => { if (p !== '/in') return sftp.status(id, STATUS_CODE.NO_SUCH_FILE); const h = Buffer.from(String(++n)); handles.set(h.toString(), { done: false }); sftp.handle(id, h); });
        sftp.on('READDIR', (id, h) => { const s = handles.get(h.toString()); if (s.done) return sftp.status(id, STATUS_CODE.EOF); s.done = true; sftp.name(id, Object.entries(files).map(([name, f]) => ({ filename: name, longname: `-rw-r--r-- 1 u u ${f.length} Jan 1 00:00 ${name}`, attrs: attrs(f) }))); });
        sftp.on('OPEN', (id, p) => { const f = files[path.basename(p)]; if (!f) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE); const h = Buffer.from(String(++n)); handles.set(h.toString(), { f }); sftp.handle(id, h); });
        sftp.on('FSTAT', (id, h) => sftp.attrs(id, attrs(handles.get(h.toString()).f)));
        sftp.on('READ', (id, h, off, len) => { const f = handles.get(h.toString()).f; if (off >= f.length) return sftp.status(id, STATUS_CODE.EOF); sftp.data(id, f.subarray(off, off + len)); });
        sftp.on('CLOSE', (id, h) => { handles.delete(h.toString()); sftp.status(id, STATUS_CODE.OK); });
      })));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const keep = T.drivers.sftp;
    T.drivers.sftp = real.sftp;
    try {
      const port = srv.address().port, base = { host: '127.0.0.1', port, remoteFolder: '/in', filePattern: 'att_*.csv', fileFormat: 'csv', hasHeader: true };
      const got = await T.sftpFetch(base, { username: 'u', password: 'p' });
      assert.deepEqual(got.rows.map((r) => r.raw), [{ Code: 'RLC0004', Date: '2026-03-09', Time: '09:30', InOut: 'IN' }]); assert.equal(got.files[0].ok, true);
      const kind = async (cfg, creds = { username: 'u', password: 'p' }) => T.sftpFetch(cfg, creds).then(() => 'ok', (e) => e.kind);
      assert.equal(await kind(base, { username: 'u', password: 'bad' }), 'auth');
      assert.equal(await kind({ ...base, port: 1 }), 'connection');
      assert.equal(await kind({ ...base, remoteFolder: '/nope' }), 'config');
      assert.equal(await kind({ ...base, hostFingerprint: 'sha256:deadbeef' }), 'config');
      // the same connection through the API: a draft test
      assert.equal(ok(await hr.post('/api/attendance/integrations/test').send(sftpBody({ host: '127.0.0.1', port, filePattern: 'att_*.csv', credentials: { username: 'u', password: 'p' } }))).ok, true);
    } finally { T.drivers.sftp = keep; srv.close(); }
  });

  test('a host key fingerprint, when set, is passed to the SSH client', async () => {
    let seen;
    const keep = T.drivers.sftp;
    T.drivers.sftp = () => class extends keep() { async connect(o) { seen = o; return super.connect(o); } };
    ok(await hr.post('/api/attendance/integrations/test').send(sftpBody({ hostFingerprint: 'SHA256:abc123' })));
    assert.equal(seen.hostHash, 'sha256'); assert.equal(typeof seen.hostVerifier, 'function'); assert.equal(seen.hostVerifier('abc123'), true); assert.equal(seen.hostVerifier('other'), false);
    T.drivers.sftp = keep;
  });
});

describe('manual CSV / Excel import', () => {
  const header = 'Employee ID,Date,Time,Type\n';
  test('preview reports valid, invalid, unmapped and duplicate records and writes nothing', async () => {
    const text = header + [
      'RLC0004,10/03/2026,09:30,IN', 'RLC0004,10/03/2026,18:00,OUT', // valid, new
      'RLC0004,10/03/2026,09:30,IN', // repeated in the file
      'RLC0005,31/02/2026,09:30,IN', 'RLC0005,10/03/2026,,IN', 'RLC0005,10/03/2026,09:30,WRONG', ',10/03/2026,09:30,IN', // invalid x4
      'M-777,10/03/2026,09:30,IN', // unmapped
      'RLC0004,09/03/2026,09:50,IN', // already imported earlier through another source at the same instant
    ].join('\n');
    const before = await ExternalPunch.countDocuments();
    const p = ok(await hr.post('/api/attendance/import/preview').send({ file: csvFile(text) }));
    assert.deepEqual([p.total, p.valid, p.invalid, p.unmapped, p.duplicates], [9, 3, 4, 1, 1]);
    assert.deepEqual(p.unmappedIds, [{ externalId: 'M-777', count: 1 }]); assert.equal(p.invalidRows.length, 4); assert.match(p.invalidRows[0].message, /date/i);
    assert.deepEqual(p.columns, { employeeId: 'Employee ID', date: 'Date', time: 'Time', type: 'Type' });
    assert.equal(await ExternalPunch.countDocuments(), before);
    assert.equal(await rowOf('RLC0004', '2026-03-10') ? (await rowOf('RLC0004', '2026-03-10')).source : null, 'sql'); // untouched: still the SQL punches
  });

  test('importing adds only the valid records, once', async () => {
    const text = header + ['RLC0003,16/03/2026,09:30,IN', 'RLC0003,16/03/2026,18:00,OUT', 'RLC0003,31/02/2026,09:30,IN', 'M-778,16/03/2026,09:30,IN'].join('\n');
    const r = ok(await hr.post('/api/attendance/import').send({ file: csvFile(text) }));
    assert.deepEqual([r.imported, r.invalid, r.unmapped, r.failed], [2, 1, 1, 0]);
    const row = await rowOf('RLC0003', '2026-03-16'); assert.equal(row.source, 'import'); assert.equal(row.status, 'present'); assert.equal(row.effectiveHours, 8.5);
    const again = ok(await hr.post('/api/attendance/import').send({ file: csvFile(text) }));
    assert.deepEqual([again.imported, again.duplicates], [0, 2]); assert.equal(await AttendancePunch.countDocuments({ attendance: row._id }), 2);
    assert.ok(await AuditLog.findOne({ action: 'Attendance Imported', detail: /Source: file/ }));
    assert.equal(ok(await hr.get('/api/attendance/unmapped-records?q=M-778')).total, 1);
  });

  test('an identical punch from a second source is not added twice', async () => {
    const before = await countPunches('RLC0003');
    const r = ok(await hr.post('/api/attendance/import').send({ file: csvFile(header + 'RLC0003,16/03/2026,09:30,IN\n', 'again.csv') }));
    assert.equal(r.duplicates + r.imported, 1); assert.equal(r.imported, 0); assert.equal(await countPunches('RLC0003'), before);
  });

  test('Excel files, with real date and time cells', async () => {
    const buf = await xlsxBuf([['Employee ID', 'Date', 'Time', 'Type'], ['RLC0005', new Date(Date.UTC(2026, 2, 17)), 0.395833333, 'IN'], ['RLC0005', new Date(Date.UTC(2026, 2, 17)), 0.75, 'OUT'], ['RLC0005', 'nonsense', 0.5, 'IN']]);
    const file = { name: 'punches.xlsx', data: buf.toString('base64') };
    const p = ok(await hr.post('/api/attendance/import/preview').send({ file }));
    assert.deepEqual([p.total, p.valid, p.invalid], [3, 2, 1]);
    const r = ok(await hr.post('/api/attendance/import').send({ file }));
    assert.equal(r.imported, 2);
    const row = await rowOf('RLC0005', '2026-03-17'); assert.equal(row.checkIn.toISOString(), at('2026-03-17', '09:30').toISOString()); assert.equal(row.checkOut.toISOString(), at('2026-03-17', '18:00').toISOString()); assert.equal(row.effectiveHours, 8.5);
  });

  test('columns the file calls something else can be chosen; bad files are refused', async () => {
    const text = 'Badge,When,Dir\nRLC0004,2026-03-18 09:30:00,in\nRLC0004,2026-03-18 18:00:00,out\n';
    const first = ok(await hr.post('/api/attendance/import/preview').send({ file: csvFile(text) }));
    assert.deepEqual(first.columns, { employeeId: 'Badge' }); // 'When' and 'Dir' are not guessed
    assert.equal(first.valid, 0); assert.equal(first.canImport, false); assert.match(first.message, /Date/);
    const chosen = ok(await hr.post('/api/attendance/import/preview').send({ file: csvFile(text), columns: { date: 'When', type: 'Dir' } }));
    assert.deepEqual([chosen.valid, chosen.invalid], [2, 0]);
    assert.equal((await hr.post('/api/attendance/import').send({ file: csvFile(text) })).status, 400);
    assert.equal((await hr.post('/api/attendance/import/preview').send({})).status, 400);
    assert.equal((await hr.post('/api/attendance/import/preview').send({ file: { name: 'a.pdf', data: b64('%PDF') } })).status, 400);
    assert.equal((await hr.post('/api/attendance/import/preview').send({ file: { name: 'a.xlsx', data: b64('PK-not-really') } })).status, 400);
    assert.equal((await hr.post('/api/attendance/import/preview').send({ file: { name: 'a.xls', data: b64('x') } })).status, 400);
    assert.equal((await hr.post('/api/attendance/import/preview').send({ file: csvFile('Employee ID,Date,Time\n') })).status, 400);
  });

  test('punches in the future and before joining are invalid', async () => {
    const e = await emp('RLC0004');
    const before = A.ymdOf(e.dateOfJoining) > '1990-01-02' ? '1990-01-02' : null;
    const p = ok(await hr.post('/api/attendance/import/preview').send({ file: csvFile(header + `RLC0004,01/01/2090,09:30,IN\n${before ? `RLC0004,02/01/1990,09:30,IN\n` : ''}`) }));
    assert.equal(p.valid, 0); assert.ok(p.invalidRows.some((r) => /future/.test(r.message)));
    if (before) assert.ok(p.invalidRows.some((r) => /joining/.test(r.message)));
  });
});

describe('employee mapping', () => {
  let m;
  test('add, search, edit and delete a mapping; Employee ID needs no email', async () => {
    assert.equal((await hr.post('/api/attendance/employee-mappings').send({ externalId: '', employeeId: 'RLC0021' })).status, 400);
    assert.equal((await hr.post('/api/attendance/employee-mappings').send({ externalId: '5001', employeeId: 'NOPE' })).body.fields.employeeId, 'No employee has this Employee ID');
    m = ok(await hr.post('/api/attendance/employee-mappings').send({ externalId: 'Machine-5001', employeeId: 'rlc0004', note: 'Gate 1' }), 201);
    assert.equal(m.employee.code, 'RLC0004');
    assert.equal((await hr.post('/api/attendance/employee-mappings').send({ externalId: 'MACHINE-5001', employeeId: 'RLC0005' })).status, 400); // external ids match case-insensitively
    assert.equal(ok(await hr.get('/api/attendance/employee-mappings?q=machine-5')).total, 1);
    assert.equal(ok(await hr.get('/api/attendance/employee-mappings?q=RLC0004')).total >= 1, true);
    assert.equal(ok(await hr.get('/api/attendance/employee-mappings?q=zzzz')).total, 0);
    const e = ok(await hr.put(`/api/attendance/employee-mappings/${m.id}`).send({ externalId: 'Machine-5001', employeeId: 'RLC0005', note: 'Moved' }));
    assert.equal(e.employee.code, 'RLC0005');
    assert.equal((await hr.put('/api/attendance/employee-mappings/bad').send({})).status, 404);
    ok(await hr.delete(`/api/attendance/employee-mappings/${m.id}`));
    assert.equal(await EmployeeMapping.countDocuments({ externalId: 'Machine-5001' }), 0);
    assert.equal((await hr.delete(`/api/attendance/employee-mappings/${m.id}`)).status, 404);
    assert.equal(await AuditLog.countDocuments({ action: 'Employee Mapping Changed' }) >= 4, true);
  });

  test('a mapping beats a matching Employee ID, and an integration-specific mapping beats a general one', async () => {
    const I = require('../integrations/importer');
    const ctx = await A.loadCtx((await emp('RLC0004')).organizationId);
    ok(await hr.post('/api/attendance/employee-mappings').send({ externalId: 'RLC0003', employeeId: 'RLC0011' }), 201);
    const integ = await AttendanceIntegration.findOne({ type: 'api' });
    ok(await hr.post('/api/attendance/employee-mappings').send({ externalId: 'RLC0003', employeeId: 'RLC0002', integrationId: String(integ._id) }), 201);
    const one = async (opts) => (await I.resolveEmployees(ctx.orgId, ['RLC0003', 'rlc0004'], opts));
    assert.equal((await one({})).get('rlc0003').employeeId, 'RLC0011'); // general mapping over the Employee ID
    assert.equal((await one({ integration: integ })).get('rlc0003').employeeId, 'RLC0002'); // the integration's own mapping first
    assert.equal((await one({ match: 'employeeId' })).get('rlc0003').employeeId, 'RLC0003'); // mapping off: Employee ID only
    assert.equal((await one({ match: 'mapping' })).get('rlc0004'), undefined); // Employee ID off: mapping only
    assert.equal((await one({})).get('rlc0004').employeeId, 'RLC0004'); // case-insensitive Employee ID fallback
    assert.equal((await hr.post('/api/attendance/employee-mappings').send({ externalId: 'X', employeeId: 'RLC0004', integrationId: 'bad' })).status, 400);
    await EmployeeMapping.deleteMany({ externalId: 'RLC0003' }); // keep the rest of the suite on plain Employee ID matching
  });

  test('bulk mapping from pasted text and from an Excel file, with row-level problems', async () => {
    const text = 'Machine ID,Employee ID\n2001,RLC0004\n2002,RLC0005\n2003,NOPE\n2001,RLC0007\n,RLC0004\n2004,RLC0011';
    const r = ok(await hr.post('/api/attendance/employee-mappings/bulk').send({ text }));
    assert.deepEqual([r.created, r.updated, r.skipped], [3, 0, 3]); assert.equal(r.problems.length, 3);
    assert.ok(r.problems.some((p) => /NOPE/.test(p.message))); assert.ok(r.problems.some((p) => /more than once/.test(p.message)));
    const again = ok(await hr.post('/api/attendance/employee-mappings/bulk').send({ text: '2001\tRLC0013\n2005\tRLC0002' }));
    assert.deepEqual([again.created, again.updated], [1, 1]);
    assert.equal((await EmployeeMapping.findOne({ externalId: '2001' }).populate('employee')).employee.employeeId, 'RLC0013');
    const buf = await xlsxBuf([['External ID', 'Employee ID'], [3001, 'RLC0004'], [3002, 'RLC0005']]);
    assert.equal(ok(await hr.post('/api/attendance/employee-mappings/bulk').send({ file: { name: 'm.xlsx', data: buf.toString('base64') } })).created, 2);
    assert.equal((await hr.post('/api/attendance/employee-mappings/bulk').send({})).status, 400);
    assert.equal((await hr.post('/api/attendance/employee-mappings/bulk').send({ text: 'a,b', integrationId: 'bad' })).status, 400);
    assert.ok(await AuditLog.findOne({ action: 'Employee Mapping Changed', detail: /bulk/ }));
  });

  test('adding a mapping reprocesses the records waiting for it', async () => {
    const r = ok(await hr.post('/api/attendance/import').send({ file: csvFile('Employee ID,Date,Time,Type\nGATE-9,19/03/2026,09:30,IN\nGATE-9,19/03/2026,18:00,OUT\n') }));
    assert.equal(r.unmapped, 2);
    const created = ok(await hr.post('/api/attendance/employee-mappings').send({ externalId: 'gate-9', employeeId: 'RLC0013' }), 201);
    assert.equal(created.reprocessed.imported, 2);
    assert.equal((await rowOf('RLC0013', '2026-03-19')).status, 'present');
  });
});

describe('overnight punches, auto types and locks', () => {
  const header = 'Employee ID,Date,Time,Type\n';
  test('an overnight shift stays one record on the day it started', async () => {
    const e = await emp('RLC0011');
    ok(await hr.post('/api/shift-assignments/assign').send({ employeeIds: [String(e._id)], shiftId: S.NIGHT.id, effectiveFrom: '2026-03-01' }));
    const r = ok(await hr.post('/api/attendance/import').send({ file: csvFile(header + 'RLC0011,22/03/2026,22:05,IN\nRLC0011,23/03/2026,06:10,OUT\n') }));
    assert.equal(r.imported, 2);
    const row = await rowOf('RLC0011', '2026-03-22');
    assert.equal(row.shift.overnight, true); assert.equal(row.lateByMinutes, 0); assert.equal(row.earlyByMinutes, 0); assert.equal(row.effectiveHours, 8.08); assert.equal(row.status, 'present');
    assert.equal(await rowOf('RLC0011', '2026-03-23'), null);
    assert.equal(await Attendance.countDocuments({ employee: e._id, date: { $gte: new Date('2026-03-22'), $lte: new Date('2026-03-24') } }), 1);
  });

  test('punches with no in/out marker alternate by time, even when they arrive out of order', async () => {
    const e = await emp('RLC0007');
    ok(await hr.post('/api/shift-assignments/assign').send({ employeeIds: [String(e._id)], shiftId: S.NIGHT.id, effectiveFrom: '2026-03-01' }));
    ok(await hr.post('/api/attendance/import').send({ file: csvFile('Employee ID,Date,Time\nRLC0007,25/03/2026,22:00\n') }));
    assert.equal((await rowOf('RLC0007', '2026-03-25')).checkOut, undefined);
    ok(await hr.post('/api/attendance/import').send({ file: csvFile('Employee ID,Date,Time\nRLC0007,26/03/2026,06:00\n') })); // the morning punch arrives later: still the 25th's shift
    let row = await rowOf('RLC0007', '2026-03-25');
    const ps = await AttendancePunch.find({ attendance: row._id }).sort({ at: 1 });
    assert.deepEqual(ps.map((p) => p.type), ['in', 'out']); assert.equal(ps.every((p) => p.typeAuto), true);
    assert.equal(row.effectiveHours, 8); assert.equal(row.status, 'present');
    assert.equal(await rowOf('RLC0007', '2026-03-26'), null);
    // a pair of earlier punches in the middle shifts the order: the types follow the times
    ok(await hr.post('/api/attendance/import').send({ file: csvFile('Employee ID,Date,Time\nRLC0007,25/03/2026,23:30\nRLC0007,26/03/2026,00:10\n') }));
    row = await rowOf('RLC0007', '2026-03-25');
    assert.deepEqual((await AttendancePunch.find({ attendance: row._id }).sort({ at: 1 })).map((p) => p.type), ['in', 'out', 'in', 'out']);
    assert.equal(row.breakHours, 0.67); assert.equal(row.effectiveHours, 7.33); // 23:30-00:10 away: counted as a break by the engine
  });

  test('a locked day fails those records only; unlocking and reprocessing imports them', async () => {
    const lock = ok(await hr.post('/api/attendance/locks').send({ scope: 'date', date: '2026-03-20', reason: 'Payroll' }), 201);
    const r = ok(await hr.post('/api/attendance/import').send({ file: csvFile(header + 'RLC0003,20/03/2026,09:30,IN\nRLC0003,21/03/2026,09:30,IN\n') }));
    assert.deepEqual([r.imported, r.failed], [1, 1]); assert.match(r.errors[0].message, /locked/);
    assert.equal(await rowOf('RLC0003', '2026-03-20'), null); assert.ok(await rowOf('RLC0003', '2026-03-21'));
    const list = ok(await hr.get('/api/attendance/unmapped-records?status=failed'));
    assert.equal(list.total, 1); assert.equal(list.items[0].status, 'failed'); assert.match(list.items[0].error, /locked/);
    const still = ok(await hr.post('/api/attendance/unmapped-records/reprocess').send({ all: true }));
    assert.equal(still.failed, 1); assert.equal(still.imported, 0);
    ok(await hr.post(`/api/attendance/locks/${lock.id}/unlock`).send({ reason: 'Corrections' }));
    const done = ok(await hr.post('/api/attendance/unmapped-records/reprocess').send({ ids: [list.items[0].id] }));
    assert.equal(done.imported, 1); assert.ok(await rowOf('RLC0003', '2026-03-20'));
    assert.equal(ok(await hr.get('/api/attendance/unmapped-records?status=failed')).total, 0);
    assert.equal((await hr.post('/api/attendance/unmapped-records/reprocess').send({})).status, 400);
  });

  test('a punch from a former employee is refused, not imported', async () => {
    await Employee.updateOne({ employeeId: 'RLC0002' }, { employmentStatus: 'resigned' });
    const p = ok(await hr.post('/api/attendance/import/preview').send({ file: csvFile(header + 'RLC0002,05/03/2026,09:30,IN\n') }));
    assert.equal(p.invalid, 1); assert.match(p.invalidRows[0].message, /no longer active/);
    await Employee.updateOne({ employeeId: 'RLC0002' }, { employmentStatus: 'active' });
  });
});

describe('vendor adapters and audit', () => {
  test('adapter presets fill in field names, and the configured names always win', async () => {
    const cat = ok(await hr.get('/api/attendance/integration-adapters')).adapters;
    assert.deepEqual(cat.map((a) => a.id).sort(), ['essl', 'generic', 'matrix', 'zkteco']);
    const AD = require('../integrations/adapters');
    const zk = { vendor: 'zkteco', type: 'sql', config: {} };
    assert.deepEqual(AD.effectiveFields(zk), { employeeId: 'USERID', date: 'CHECKTIME', time: '', type: 'CHECKTYPE', recordId: '' });
    assert.equal(AD.effectiveFields({ ...zk, config: { fields: { employeeId: 'BADGE' } } }).employeeId, 'BADGE');
    assert.deepEqual(AD.toRecord(zk, { USERID: 1045, CHECKTIME: new Date(Date.UTC(2026, 2, 9, 9, 15, 7)), CHECKTYPE: '1' }, 'r'), { ref: 'r', empId: '1045', recordId: undefined, date: '2026-03-09', time: '09:15:07', type: 'out' }); // ZKTeco: 1 = check-out
    assert.equal(AD.toRecord({ vendor: 'matrix', type: 'api', config: {} }, { userid: 'A1', date: '09/03/2026', time: '9:30 PM', entryexittype: 'Exit' }, 'r').time, '21:30:00');
    // an unsaved vendor integration works end to end with no field names typed in
    sqlRows = [{ USERID: 'RLC0004', CHECKTIME: '2026-03-27 09:30:00', CHECKTYPE: '0' }, { USERID: 'RLC0004', CHECKTIME: '2026-03-27 18:00:00', CHECKTYPE: '1' }];
    const r = ok(await hr.post('/api/attendance/integrations').send({ name: 'ZK box', type: 'sql', vendor: 'zkteco', dialect: 'postgres', host: 'db.local', database: 'zk', table: 'CHECKINOUT', credentials: { username: 'reader', password: 'dbpass' } }), 201);
    ok(await hr.post(`/api/attendance/integrations/${r.id}/enable`).send({}));
    assert.equal(ok(await hr.post(`/api/attendance/integrations/${r.id}/sync`).send({})).recordsImported, 2);
    assert.equal((await rowOf('RLC0004', '2026-03-27')).status, 'present');
  });

  test('every integration event is audited, and no credential is in any audit entry', async () => {
    for (const a of ['Integration Created', 'Integration Updated', 'Integration Enabled', 'Integration Disabled', 'Integration Connection Tested', 'Integration Sync Started', 'Integration Sync Completed', 'Integration Sync Failed',
      'Employee Mapping Changed', 'Attendance Imported', 'Attendance Reprocessed']) assert.ok(await AuditLog.findOne({ action: a }), a);
    const entry = await AuditLog.findOne({ action: 'Integration Created' });
    assert.ok(entry.userName && entry.at);
    const logs = (await admin.get('/api/audit?limit=100')).body;
    assert.equal(JSON.stringify(logs).includes('k-live-123'), false);
    const all = JSON.stringify(await AuditLog.find().lean());
    for (const s of SECRETS) assert.equal(all.includes(s), false, s);
  });

  test('only one sync runs at a time per integration', async () => {
    const i = await AttendanceIntegration.findOne({ name: 'Gate API' });
    await AttendanceIntegration.updateOne({ _id: i._id }, { enabled: true, syncing: new Date() });
    assert.equal((await hr.post(`/api/attendance/integrations/${i._id}/sync`).send({})).status, 409);
    await AttendanceIntegration.updateOne({ _id: i._id }, { syncing: new Date(Date.now() - 20 * 6e4) }); // a stale lease from a crashed run is ignored
    assert.equal((await hr.post(`/api/attendance/integrations/${i._id}/sync`).send({})).status, 200);
  });
});
