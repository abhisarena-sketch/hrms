const path = require('path');
const fs = require('fs');
const express = require('express');
const { HttpError, platformAudit, auth } = require('./lib');
const modules = require('./modules');
const { resolveTenant, tenantOnly, platformOnly } = require('./tenant');
const { limiters } = require('./ratelimit');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY); // set when behind a load balancer so req.ip is the real client
// Document uploads and bulk imports carry files as base64; those routes parse their own (larger) bodies after authentication.
const BIG_BODY = /^\/api\/(employees\/(import|[^/]+\/documents)|regularizations|leave\/requests|attendance\/(import|employee-mappings\/bulk)|payroll-inputs\/imports\/validate|careers\/(jobs\/[^/]+\/apply|me\/(applications|onboarding))|onboarding\/policies)/;
const json = express.json({ limit: '1mb' });
app.use((req, res, next) => (BIG_BODY.test(req.path) ? next() : json(req, res, next)));

app.use('/api', limiters.api);
app.use('/api', (_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  next();
});
// Cron (no hostname/tenant: it works across organizations, guarded by CRON_SECRET)
app.use('/api/cron', require('./routes/cron'));
// Every API request first resolves its tenant from the hostname (admin.* = platform, <sub>.* = that organization); unknown or inactive tenants stop here.
app.use('/api', resolveTenant);
// Public: lets the SPA pick the right login screen. Only the organization's display name is exposed.
app.get('/api/tenant', (req, res) => res.json(req.tenant.kind === 'tenant' ? { kind: 'tenant', name: req.tenant.org.name, code: req.tenant.org.code, logo: req.tenant.org.logo } : { kind: 'platform' }));
// Platform admin API: admin host only. On a client host it is refused and recorded, never served.
app.use('/api/platform', async (req, _res, next) => {
  if (req.tenant.kind === 'platform') return next();
  await platformAudit('Unauthorized Platform Access Attempt', { actor: 'anonymous', detail: 'platform API requested on a client host', targetOrgId: req.tenant.org._id });
  next(new HttpError(403, 'You do not have permission to do this'));
});
app.use('/api/platform/auth/login', limiters.login);
app.use('/api/platform/auth/mfa', limiters.login);
app.use('/api/platform/auth/reset', limiters.reset);
app.use('/api/platform', platformOnly, require('./routes/platform'));
// Everything below is a client HRMS route and only exists on a client host.
app.use('/api', tenantOnly);
// Module entitlements: one check for every module-owned path, before any router or service runs.
app.use('/api', modules.enforce);
app.get('/api/modules', auth, async (req, res) => res.json({ modules: [...(await modules.enabledSet(req.org))] }));
app.use('/api/careers', require('./routes/careers')); // Recruitment: public career portal and passwordless candidate access (no staff login)
app.use('/api/careers/me/onboarding', require('./routes/onboardingPortal')); // Recruitment Phase 3: the new-hire onboarding hub (candidate session, signed offer required)
app.use('/api/auth/login', limiters.login);
app.use('/api/auth/forgot', limiters.forgot);
app.use('/api/auth/reset', limiters.reset);
app.use('/api/auth', require('./routes/auth'));
app.use('/api/employees', require('./routes/bulk'));
app.use('/api/employees', require('./routes/documents'));
app.use('/api/employees', require('./routes/employees'));
app.use('/api', require('./routes/config'));
app.use('/api', require('./routes/dayrecords'));
app.use('/api', require('./routes/shifts'));
app.use('/api', require('./routes/attendance'));
app.use('/api', require('./routes/regularization'));
app.use('/api', require('./routes/separationConfig')); // separation reasons and custom workflows (settings)
app.use('/api', require('./routes/separation'));
app.use('/api/import-center', require('./routes/importCenter')); // bulk imports and bulk employee activation / deactivation
app.use('/api', require('./routes/leave'));
app.use('/api', require('./routes/integrations'));
app.use('/api', require('./routes/reports'));
app.use('/api/compensation', require('./routes/compensation'));
app.use('/api/payroll-inputs', require('./routes/payrollInputs')); // Phase 7: bulk payroll inputs, adjustments, corrections and reversals (Super Admin only)
app.use('/api/payroll-config', require('./routes/payrollConfig')); // Phase 6: Payroll Configuration & Rules Center (Super Admin only)
app.use('/api/agents', require('./routes/agents')); // Configuration and Payroll Processing agents (rule-based, Super Admin only)
app.use('/api/payroll/control', require('./routes/payrollControl')); // Phase 8: Payroll Control & Reconciliation Center (Super Admin only); before /api/payroll
app.use('/api/payroll/year-end', require('./routes/yearEnd')); // Phase 10: year-end payroll and tax closure (Super Admin only); before /api/payroll
app.use('/api/payroll/outputs', require('./routes/payrollOutputs')); // before /api/payroll so its limiter and auth run once per request
app.use('/api/payroll/fnf', require('./routes/fnf')); // full and final settlement; also before /api/payroll
app.use('/api/payroll', require('./routes/payroll'));
app.use('/api/statutory', require('./routes/statutory'));
app.use('/api/system-settings', require('./routes/systemSettings')); // outgoing mail (Super Admin)
app.use('/api/hiring-config', require('./routes/hiringConfig')); // Recruitment Phase 4: HR configuration centre
app.use('/api/conversion', require('./routes/conversion')); // Recruitment Phase 4: Mark as Joined (candidate -> employee)
app.use('/api/onboarding', require('./routes/onboarding')); // Recruitment Phase 3: HR onboarding administration
app.use('/api/interviews', require('./routes/interviews')); // Recruitment Phase 2: interview rounds, scheduling, scorecards
app.use('/api/offers', require('./routes/offers')); // Recruitment Phase 2: offer templates, approval, dispatch
app.use('/api/recruitment', require('./routes/recruitment')); // Recruitment Phase 1: requisitions, approvals, candidates, pipeline
app.use('/api', require('./routes/admin'));
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

// Production: serve the built client
const dist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.use((_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// Errors: never echo internals or request bodies
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') err = new HttpError(400, 'Invalid JSON');
  if (err.type === 'entity.too.large') err = new HttpError(413, 'Request too large');
  const status = err.status || 500;
  if (status === 500) console.error('server error:', err.name, err.message.slice(0, 200));
  res.status(status).json({ error: status === 500 && !err.expose ? 'Something went wrong' : err.message, fields: err.fields, code: err.code === 'MODULE_DISABLED' ? err.code : undefined, module: err.module });
});

module.exports = app;
