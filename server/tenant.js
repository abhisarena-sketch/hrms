// Centralised tenant resolution. The ONLY place that parses the hostname.
//   admin.<BASE_DOMAIN>      -> platform admin portal
//   <sub>.<BASE_DOMAIN>      -> that organization's HRMS
// Nothing here trusts a URL parameter, body field, header other than Host (X-Forwarded-Host only if TRUST_PROXY is set) or cookie.
const { HttpError } = require('./lib');
const { Organization } = require('./models');
const scope = require('./tenantScope');

const baseDomain = () => String(process.env.BASE_DOMAIN || 'hrms.workfonic.com').toLowerCase();
const PLATFORM_SUB = 'admin';
const RESERVED = ['admin', 'www', 'api', 'app', 'mail', 'support', 'help', 'docs'];
const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;

// Why a subdomain cannot be used, or null. Shared by the platform admin API and host parsing.
const subdomainProblem = (s) => {
  if (typeof s !== 'string' || !s) return 'Subdomain is required';
  if (s !== s.toLowerCase()) return 'Subdomain must be lowercase';
  if (/\s/.test(s)) return 'Subdomain cannot contain spaces';
  if (!SUBDOMAIN_RE.test(s)) return 'Use 1-30 lowercase letters, numbers or hyphens (not at the start or end)';
  if (RESERVED.includes(s)) return 'That subdomain is reserved';
  return null;
};

// Dedicated hostnames, for installations whose address is not <sub>.<BASE_DOMAIN>:
//   PLATFORM_HOST=console.hrms.theroylegalconsultant.com     the Master Admin Console
//   TENANT_HOSTS=hrms.theroylegalconsultant.com=rlc          host=subdomain, comma separated; careers.<host> is its candidate site
// These are the production addresses unless the environment says otherwise.
const live = (v) => (process.env.NODE_ENV === 'production' ? v : '');
const platformHost = () => String(process.env.PLATFORM_HOST || live('console.hrms.theroylegalconsultant.com')).toLowerCase();
const tenantHosts = () => new Map(String(process.env.TENANT_HOSTS || live('hrms.theroylegalconsultant.com=rlc')).toLowerCase().split(',').map((p) => p.split('=').map((s) => s.trim())).filter(([h, s]) => h && s));
const scheme = () => process.env.PUBLIC_SCHEME || 'https';
// The one place links get their host from.
const hostFor = (sub) => [...tenantHosts()].find(([, s]) => s === sub)?.[0] || `${sub}.${baseDomain()}`;
const clientUrl = (sub) => `${scheme()}://${hostFor(sub)}`;
const platformUrl = () => `${scheme()}://${platformHost() || `${PLATFORM_SUB}.${baseDomain()}`}`;

// Development/test only: a host that is not under BASE_DOMAIN (127.0.0.1, bare localhost) falls back to this organization.
// Never honoured in production, so production hostnames always decide the tenant.
const devDefault = () => (process.env.NODE_ENV === 'production' ? '' : process.env.DEFAULT_TENANT || (process.env.NODE_ENV === 'test' ? 'rlc' : ''));

// -> { kind: 'platform' } | { kind: 'tenant', sub } | { kind: 'unknown' }
const parseHost = (hostname) => {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  const base = baseDomain();
  if (host && host === platformHost()) return { kind: 'platform' };
  const mapped = tenantHosts(), careersOf = host.startsWith('careers.') && mapped.get(host.slice(8));
  if (mapped.has(host)) return { kind: 'tenant', sub: mapped.get(host), careers: false };
  if (careersOf) return { kind: 'tenant', sub: careersOf, careers: true };
  if (host.endsWith('.' + base)) {
    const label = host.slice(0, -(base.length + 1));
    if (label === PLATFORM_SUB) return { kind: 'platform' };
    const sub = label.startsWith('careers.') ? label.slice(8) : label; // careers.<sub>.<BASE_DOMAIN> is the same organization's candidate site
    return subdomainProblem(sub) ? { kind: 'unknown' } : { kind: 'tenant', sub, careers: sub !== label };
  }
  const d = devDefault();
  return d ? { kind: 'tenant', sub: d } : { kind: 'unknown' };
};

// Resolves the organization for every /api request and opens the tenant context the Mongoose plugin enforces.
const resolveTenant = async (req, _res, next) => {
  const h = parseHost(req.hostname);
  if (h.kind === 'platform') { req.tenant = { kind: 'platform' }; return scope.run({ kind: 'platform' }, next); }
  if (h.kind === 'unknown') throw new HttpError(404, 'Organization not found');
  if (h.careers && !/^\/(careers|tenant)(\/|$)/.test(req.path)) throw new HttpError(404, 'Not found'); // the candidate host serves candidate APIs only, never staff ones
  const org = await scope.system(() => Organization.findOne({ subdomain: h.sub }).lean());
  if (!org) throw new HttpError(404, 'Organization not found');
  if (org.status === 'inactive') throw new HttpError(403, 'This organization is currently inactive.');
  req.tenant = { kind: 'tenant', org };
  req.org = org._id; // from the hostname, never from the client; auth() checks the signed-in user belongs to it
  // a client may never name its own organization
  if (req.body && typeof req.body === 'object') delete req.body.organizationId;
  scope.run({ kind: 'tenant', org: org._id }, next);
};

const tenantOnly = (req, _res, next) => (req.tenant?.kind === 'tenant' ? next() : next(new HttpError(404, 'Not found')));
const platformOnly = (req, _res, next) => (req.tenant?.kind === 'platform' ? next() : next(new HttpError(404, 'Not found')));

module.exports = { tenantHosts, hostFor, clientUrl, platformUrl, baseDomain, RESERVED, subdomainProblem, parseHost, resolveTenant, tenantOnly, platformOnly };
