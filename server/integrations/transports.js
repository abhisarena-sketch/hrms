// Phase 7: the three ways of getting raw records from an external system: an HTTP API, a SQL database (MySQL / SQL Server / PostgreSQL) and an SFTP folder.
// Each transport returns plain raw records; turning them into punches is the adapter's job. Credentials arrive decrypted in `creds`, are used only
// to connect, and never appear in a message: every failure is turned into a fixed, safe sentence by `fail()`.
const N = require('./normalize');

class IntegrationError extends Error {
  // kind: 'auth' (credentials refused), 'connection' (cannot reach it), 'config' (setup is wrong), 'other'
  constructor(kind, message) { super(message); this.kind = kind; }
}
const fail = (kind, message) => new IntegrationError(kind, message);

// Drivers are loaded on first use and can be swapped (tests do this to stand in for a database server).
const drivers = {
  pg: () => require('pg'),
  mysql: () => require('mysql2/promise'),
  mssql: () => require('mssql'),
  sftp: () => require('ssh2-sftp-client'),
  fetch: (...a) => fetch(...a),
};

const NET = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ESOCKET', 'ETIMEOUT', 'EPIPE', 'ERR_SOCKET_CONNECTION_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT']);
const TIMEOUT_MS = 30000, MAX_RESPONSE = 25 * 1024 * 1024, MAX_ROWS = 100000, MAX_FILES = 50;

// ---------- API ----------
const apiHeaders = (cfg, creds) => {
  const h = { Accept: 'application/json', 'User-Agent': 'HRMS-Integration/1.0' };
  if (cfg.authType === 'api_key') h[cfg.apiKeyHeader || 'X-API-Key'] = creds.apiKey || '';
  else if (cfg.authType === 'bearer') h.Authorization = `Bearer ${creds.apiKey || ''}`;
  else if (cfg.authType === 'basic') h.Authorization = `Basic ${Buffer.from(`${creds.username || ''}:${creds.password || ''}`).toString('base64')}`;
  return h;
};

// The array of records inside the response: at cfg.dataPath, else the root, else the first array property.
const pickRecords = (json, dataPath) => {
  const at = dataPath ? String(dataPath).split('.').reduce((o, p) => (o && typeof o === 'object' ? o[p] : undefined), json) : json;
  let arr = at;
  if (!Array.isArray(arr) && at && typeof at === 'object' && !dataPath) arr = Object.values(at).find(Array.isArray);
  if (!Array.isArray(arr)) throw fail('config', dataPath ? `The response has no list of records at "${dataPath}"` : 'The response does not contain a list of records');
  return arr.filter((r) => r && typeof r === 'object' && !Array.isArray(r));
};

const apiFetch = async (cfg, creds, { from, to } = {}) => {
  let url;
  try { url = new URL(cfg.url); } catch { throw fail('config', 'The API URL is not valid'); }
  if (!/^https?:$/.test(url.protocol)) throw fail('config', 'The API URL must start with http:// or https://');
  if (cfg.fromParam && from) url.searchParams.set(cfg.fromParam, from);
  if (cfg.toParam && to) url.searchParams.set(cfg.toParam, to);
  let res;
  try { res = await drivers.fetch(url, { method: 'GET', headers: apiHeaders(cfg, creds), redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch (e) {
    throw fail('connection', e.name === 'TimeoutError' || e.name === 'AbortError' ? 'The API did not respond in time' : 'Could not reach the API');
  }
  if (res.status === 401 || res.status === 403) throw fail('auth', 'The API rejected the credentials');
  if (res.status >= 300 && res.status < 400) throw fail('config', 'The API redirected the request; use the final URL');
  if (!res.ok) throw fail(res.status >= 500 ? 'connection' : 'other', `The API returned HTTP ${res.status}`);
  const body = await res.text();
  if (body.length > MAX_RESPONSE) throw fail('other', 'The API response is too large');
  let json;
  try { json = JSON.parse(body); } catch { throw fail('other', 'The API did not return valid JSON'); }
  return pickRecords(json, cfg.dataPath).map((raw, i) => ({ ref: `record ${i + 1}`, raw }));
};

// ---------- SQL ----------
const IDENT = /^[A-Za-z_][A-Za-z0-9_$ ]*$/;
const identOk = (s) => typeof s === 'string' && s.length <= 128 && s.split('.').length <= 3 && s.split('.').every((p) => IDENT.test(p) && p === p.trim());
const quote = (dialect, name) => name.split('.').map((p) => (dialect === 'mysql' ? `\`${p}\`` : dialect === 'mssql' ? `[${p}]` : `"${p}"`)).join('.');
const DIALECTS = ['mysql', 'mssql', 'postgres'];
const DEFAULT_PORT = { mysql: 3306, mssql: 1433, postgres: 5432 };

const sqlFail = (e) => {
  const code = String(e?.code ?? ''), errno = e?.errno;
  if (code === '28P01' || code === '28000' || code === 'ELOGIN' || code === 'ER_ACCESS_DENIED_ERROR' || errno === 1045) return fail('auth', 'The database rejected the username or password');
  if (NET.has(code) || e?.name === 'ConnectionError' || /timeout|timed out/i.test(String(e?.message))) return fail('connection', 'Could not connect to the database server');
  if (code === '42P01' || code === 'ER_NO_SUCH_TABLE' || errno === 1146 || errno === 208) return fail('config', 'The table or view was not found');
  if (code === '42703' || code === 'ER_BAD_FIELD_ERROR' || errno === 1054 || errno === 207) return fail('config', 'One of the configured columns was not found in the table');
  if (code === '3D000' || code === 'ER_BAD_DB_ERROR' || errno === 1049 || errno === 4060) return fail('config', 'The database was not found');
  return fail('other', `The database returned an error${code ? ` (${code.slice(0, 30)})` : ''}`);
};

// Opens a connection and returns { run(sql, values) -> rows, close() }.
const sqlConnect = async (cfg, creds) => {
  const port = Number(cfg.port) || DEFAULT_PORT[cfg.dialect];
  const base = { host: cfg.host, port, database: cfg.database, user: creds.username, password: creds.password };
  const ssl = cfg.ssl ? { rejectUnauthorized: cfg.trustServerCertificate !== true } : undefined;
  try {
    if (cfg.dialect === 'postgres') {
      const pg = drivers.pg();
      const raw = new Set([1082, 1083, 1114]); // date, time, timestamp: keep the wall-clock text, no time-zone conversion
      const c = new pg.Client({ ...base, ssl, connectionTimeoutMillis: 10000, query_timeout: 60000, types: { getTypeParser: (oid, f) => (raw.has(oid) ? (v) => v : pg.types.getTypeParser(oid, f)) } });
      await c.connect();
      return { run: async (sql, values) => (await c.query(sql, values)).rows, close: () => c.end().catch(() => {}) };
    }
    if (cfg.dialect === 'mysql') {
      const c = await drivers.mysql().createConnection({ ...base, ssl, connectTimeout: 10000, dateStrings: true });
      return { run: async (sql, values) => (await c.query(sql, values))[0], close: () => c.end().catch(() => {}) };
    }
    const mssql = drivers.mssql();
    const pool = new mssql.ConnectionPool({ server: cfg.host, port, database: cfg.database, user: creds.username, password: creds.password, connectionTimeout: 10000, requestTimeout: 60000,
      options: { encrypt: !!cfg.ssl, trustServerCertificate: cfg.trustServerCertificate === true, useUTC: true } });
    await pool.connect();
    return { run: async (sql, values = []) => { const r = pool.request(); values.forEach((v, i) => r.input(`p${i}`, mssql.VarChar, v)); return (await r.query(sql)).recordset; }, close: () => pool.close().catch(() => {}) };
  } catch (e) { throw sqlFail(e); }
};

// SELECT of just the configured columns. Only identifiers that passed `identOk` are placed in the text; every value is a parameter.
const sqlSelect = async (cfg, creds, fields, { from, to, lastId, limit = MAX_ROWS } = {}) => {
  if (!DIALECTS.includes(cfg.dialect)) throw fail('config', 'Choose MySQL, SQL Server or PostgreSQL');
  const cols = [...new Set([...Object.values(fields), cfg.idColumn].filter(Boolean))];
  if (![cfg.table, ...cols].every(identOk)) throw fail('config', 'The table and column names may only contain letters, numbers and underscores');
  const q = (n) => quote(cfg.dialect, n), ph = (i) => (cfg.dialect === 'postgres' ? `$${i}` : cfg.dialect === 'mssql' ? `@p${i - 1}` : '?');
  const where = [], values = [];
  const add = (sql, v) => { values.push(v); where.push(sql.replace('?', ph(values.length))); };
  if (cfg.idColumn && lastId !== undefined && lastId !== null && !from) add(`${q(cfg.idColumn)} > ?`, String(lastId));
  if (from && fields.date) add(`${q(fields.date)} >= ?`, from);
  if (to && fields.date) add(`${q(fields.date)} < ?`, require('../attendance').addDays(to, 1));
  const order = cfg.idColumn ? q(cfg.idColumn) : [fields.date, fields.time].filter(Boolean).map(q).join(', ');
  const select = cols.map(q).join(', ');
  const tail = `${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${order ? ` ORDER BY ${order}` : ''}`;
  const sql = cfg.dialect === 'mssql' ? `SELECT TOP (${limit}) ${select} FROM ${q(cfg.table)}${tail}` : `SELECT ${select} FROM ${q(cfg.table)}${tail} LIMIT ${limit}`;
  const conn = await sqlConnect(cfg, creds);
  try {
    const rows = await conn.run(sql, values);
    return rows.map((raw, i) => ({ ref: `record ${i + 1}`, raw }));
  } catch (e) { throw e instanceof IntegrationError ? e : sqlFail(e); } finally { await conn.close(); }
};

// ---------- SFTP ----------
const sftpFail = (e) => {
  const code = String(e?.code ?? ''), msg = String(e?.message ?? '');
  if (/authentication methods failed|all configured authentication|permission denied \(|handshake failed/i.test(msg) || e?.level === 'client-authentication') return fail('auth', 'The SFTP server rejected the credentials');
  if (/host key|fingerprint|host denied|verification failed/i.test(msg)) return fail('config', 'The server host key does not match the configured fingerprint');
  if (NET.has(code) || /timed out|timeout|ECONNREFUSED|ENOTFOUND/i.test(msg)) return fail('connection', 'Could not connect to the SFTP server');
  if (code === 'ENOENT' || /no such file|not exist/i.test(msg) || e?.code === 2) return fail('config', 'The remote folder was not found');
  if (/private key|passphrase|key format|cannot parse/i.test(msg)) return fail('config', 'The SSH key could not be read');
  return fail('other', 'The SFTP server returned an error');
};

const globToRegex = (pattern) => new RegExp(`^${String(pattern || '*').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
const fingerprint = (s) => String(s || '').replace(/^sha256:/i, '').replace(/[:\s]/g, '').replace(/=+$/, '').toLowerCase();
const fileKey = (f) => `${f.name}|${f.size}|${f.modifyTime}`;

const sftpConnect = async (cfg, creds) => {
  const Client = drivers.sftp();
  const sftp = new Client();
  const opts = { host: cfg.host, port: Number(cfg.port) || 22, username: creds.username, readyTimeout: 15000, retries: 0 };
  if (creds.privateKey) { opts.privateKey = creds.privateKey; if (creds.passphrase) opts.passphrase = creds.passphrase; } else opts.password = creds.password;
  if (cfg.hostFingerprint) {
    const want = fingerprint(cfg.hostFingerprint);
    opts.hostHash = 'sha256';
    opts.hostVerifier = (hash) => { const h = String(hash).toLowerCase(); return h === want || Buffer.from(h, 'hex').toString('base64').replace(/=+$/, '').toLowerCase() === want; };
  }
  try { await sftp.connect(opts); } catch (e) { await sftp.end().catch(() => {}); throw sftpFail(e); }
  return sftp;
};

// Lists the files that match the pattern. Returns { files, sftp } - the caller must end the connection.
const sftpList = async (sftp, cfg) => {
  let list;
  try { list = await sftp.list(cfg.remoteFolder || '/'); } catch (e) { throw sftpFail(e); }
  const re = globToRegex(cfg.filePattern);
  return list.filter((f) => f.type === '-' && re.test(f.name)).sort((a, b) => a.modifyTime - b.modifyTime || a.name.localeCompare(b.name));
};

// Downloads and parses the files not read before (`done` = keys of files already imported). -> { rows, files: [{key, name, ok, error}] }
const sftpFetch = async (cfg, creds, { done = [], all = false } = {}) => {
  const sftp = await sftpConnect(cfg, creds);
  try {
    const seen = new Set(done);
    const fresh = (await sftpList(sftp, cfg)).filter((f) => all || !seen.has(fileKey(f))).slice(0, MAX_FILES);
    const rows = [], files = [];
    const format = { csv: 'csv', txt: 'txt', excel: 'excel' }[cfg.fileFormat] || 'auto';
    for (const f of fresh) {
      const info = { key: fileKey(f), name: f.name, ok: true };
      files.push(info);
      try {
        if (f.size > N.MAX_BYTES) throw new Error('File must be 10 MB or smaller');
        const buf = await sftp.get(`${String(cfg.remoteFolder || '/').replace(/\/+$/, '')}/${f.name}`);
        const t = await N.readTable(Buffer.isBuffer(buf) ? buf : Buffer.from(buf), { format, hasHeader: cfg.hasHeader !== false, delimiter: cfg.delimiter });
        for (const r of t.rows) rows.push({ ref: `${f.name} row ${r.row}`, raw: r.cells });
      } catch (e) { info.ok = false; info.error = e instanceof IntegrationError ? e.message : String(e.message || 'Could not read the file').slice(0, 200); }
    }
    return { rows, files };
  } finally { await sftp.end().catch(() => {}); }
};

module.exports = { IntegrationError, fail, drivers, apiFetch, sqlSelect, sqlConnect, sqlFail, identOk, sftpFetch, sftpConnect, sftpList, sftpFail, globToRegex, fileKey, DIALECTS, DEFAULT_PORT, MAX_FILES };
