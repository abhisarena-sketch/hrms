// Pushes open jobs to the organization's website: a signed webhook POST whenever a job is published, unpublished or closed, plus a manual
// "send all open jobs". The receiving site verifies X-HRMS-Signature (HMAC-SHA256 of the raw body with the shared secret). Never throws into a request.
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { Master, Organization } = require('./models');
const M = require('./recruitmentModels');
const C = require('./configModels');
const { encrypt, decrypt } = require('./crypto');
const { HttpError, bad } = require('./lib');

const TIMEOUT_MS = 8000;
const EVENTS = { published: 'job.published', unpublished: 'job.unpublished', closed: 'job.closed', sync: 'jobs.sync', test: 'ping' };

const privateIp = (ip) => {
  if (net.isIPv6(ip)) return ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip) || /^::ffff:(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(ip);
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
};
// Only public https addresses in production (the server must not be steered at its own network); plain http is allowed outside production for local testing
const checkUrl = async (raw) => {
  let u;
  try { u = new URL(raw); } catch { throw bad({ url: 'Enter a full address, for example https://www.example.com/hooks/jobs' }); }
  const prod = process.env.NODE_ENV === 'production';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && !prod)) throw bad({ url: 'The address must start with https://' });
  if (u.username || u.password) throw bad({ url: 'Remove the user name and password from the address' });
  if (prod) {
    const ips = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (!ips.length || ips.some((i) => privateIp(i.address))) throw bad({ url: 'That address is not reachable from the internet' });
  }
  return u.toString();
};

const jobPayload = async (orgId, jobs, origin) => {
  const ids = [...new Set(jobs.flatMap((j) => [j.departmentId, j.designationId, j.locationId]).filter(Boolean).map(String))];
  const n = new Map((await Master.find({ _id: { $in: ids } }).select('name').lean()).map((m) => [String(m._id), m.name]));
  return jobs.map((j) => ({ id: String(j._id), reference: j.reqId, title: j.title, department: n.get(String(j.departmentId)), designation: n.get(String(j.designationId)), location: n.get(String(j.locationId)),
    workMode: j.workMode, employmentType: j.employmentType, description: j.description, skills: j.skills, qualifications: j.qualifications, experienceMin: j.expMin, experienceMax: j.expMax, openings: Math.max(0, j.vacancies - (j.filled || 0)),
    publishedAt: j.publishedAt, status: j.status, applyUrl: `${origin}/careers/jobs/${j._id}` })); // the salary budget is internal and never included
};

const sign = (secret, body) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
const view = (f) => ({ enabled: !!f?.enabled, url: f?.url || '', secretSet: !!f?.secretEnc, lastStatus: f?.lastStatus, lastAt: f?.lastAt, lastError: f?.lastError });

// One delivery, recorded either way. Returns the log row.
const deliver = async (orgId, feed, event, jobs, origin) => {
  const org = await Organization.findById(orgId).select('name').lean();
  const body = JSON.stringify({ event, sentAt: new Date().toISOString(), organization: org?.name, jobs: await jobPayload(orgId, jobs, origin) });
  const row = { organizationId: orgId, event, jobIds: jobs.map((j) => j._id), jobCount: jobs.length };
  try {
    await checkUrl(feed.url);
    const r = await fetch(feed.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'HRMS-Jobs-Webhook/1', 'X-HRMS-Event': event, 'X-HRMS-Signature': sign(decrypt(feed.secretEnc), body) }, body });
    Object.assign(row, { ok: r.ok, httpStatus: r.status, error: r.ok ? undefined : `The website answered ${r.status}` });
  } catch (e) { Object.assign(row, { ok: false, error: String(e.fields?.url || e.message).slice(0, 200) }); }
  const log = await C.WebsiteDelivery.create(row);
  await C.WebsiteFeed.updateOne({ _id: feed._id }, { lastStatus: row.ok ? 'ok' : 'failed', lastAt: new Date(), lastError: row.error || null });
  return log;
};

// Called after a job's status changes. Fire and forget: a slow or broken website never holds up recruiting.
const notify = (req, job, kind) => {
  (async () => {
    const feed = await C.WebsiteFeed.findOne({ organizationId: req.org, enabled: true });
    if (!feed?.url || !feed.secretEnc) return;
    await deliver(req.org, feed, EVENTS[kind], [job], require('./recruitment').origin(req));
  })().catch((e) => console.error('website push failed:', e.message));
};

const newSecret = () => crypto.randomBytes(32).toString('hex');
module.exports = { EVENTS, checkUrl, deliver, notify, view, newSecret, encrypt, privateIp };
