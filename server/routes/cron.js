// Scheduled jobs for hosts without a long-running process (Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`).
// On a normal Node host the in-process schedulers in index.js do the same work and this is simply never called.
const router = require('express').Router();
const crypto = require('crypto');
const { HttpError } = require('../lib');
const { accrueAll } = require('../leave');
const { syncDue } = require('../integrations/sync');
const { runDue } = require('../reportSchedule');
const { syncAllAlerts } = require('../payrollConfig');
const { expireOffers } = require('../interviews');

const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

router.get('/', async (req, res) => {
  const secret = process.env.CRON_SECRET || '';
  if (!secret || !same(String(req.headers.authorization || ''), `Bearer ${secret}`)) throw new HttpError(401, 'Unauthorized');
  const out = {};
  for (const [name, job] of Object.entries({ leaveAccrual: accrueAll, integrationSync: syncDue, reports: runDue, payrollDeadlines: syncAllAlerts, offerExpiry: () => expireOffers() })) {
    try { await job(); out[name] = 'ok'; } catch (e) { console.error(`cron ${name} failed:`, e.message); out[name] = 'failed'; }
  }
  res.json(out);
});

module.exports = router;
