const { HttpError } = require('./lib');

// Fixed-window limiter, in memory (per server process). Keyed by client IP unless `key` is given.
// ponytail: single instance only; swap the Map for Redis if the API is ever scaled out.
const rateLimit = ({ name, windowMs, max, key = (req) => req.ip }) => {
  const hits = new Map();
  const sweep = setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset <= now) hits.delete(k); }, 60_000);
  sweep.unref();
  const mw = (req, res, next) => {
    if (!mw.enabled) return next();
    const k = key(req);
    const now = Date.now();
    let h = hits.get(k);
    if (!h || h.reset <= now) hits.set(k, (h = { n: 0, reset: now + windowMs }));
    h.n += 1;
    res.set({ 'RateLimit-Limit': max, 'RateLimit-Remaining': Math.max(max - h.n, 0) });
    if (h.n > max) {
      const wait = Math.ceil((h.reset - now) / 1000);
      res.set('Retry-After', wait);
      return next(new HttpError(429, `Too many requests. Try again in ${wait > 90 ? Math.ceil(wait / 60) + ' minutes' : wait + ' seconds'}.`));
    }
    next();
  };
  mw.enabled = process.env.NODE_ENV !== 'test'; // tests opt in
  mw.reset = () => hits.clear();
  mw.limits = { windowMs, max };
  return mw;
};

const MIN = 60_000;
const limiters = {
  api: rateLimit({ name: 'api', windowMs: MIN, max: 300 }),                    // everything under /api, per IP
  login: rateLimit({ name: 'login', windowMs: 15 * MIN, max: 20 }),            // per IP, on top of the 5-failure account lock
  forgot: rateLimit({ name: 'forgot', windowMs: 60 * MIN, max: 5 }),           // per IP
  reset: rateLimit({ name: 'reset', windowMs: 60 * MIN, max: 10 }),            // per IP: stops reset-token guessing
  careersAccess: rateLimit({ name: 'careersAccess', windowMs: 60 * MIN, max: 20 }), // per IP: candidate access-link requests and redemptions
  careersApply: rateLimit({ name: 'careersApply', windowMs: 60 * MIN, max: 30 }),   // per IP: public application submissions
  reveal: rateLimit({ name: 'reveal', windowMs: 10 * MIN, max: 30, key: (req) => String(req.user?._id || req.ip) }), // per user
  reportExport: rateLimit({ name: 'reportExport', windowMs: MIN, max: 12, key: (req) => String(req.user?._id || req.ip) }), // per user: exports are heavy
  write: rateLimit({ name: 'write', windowMs: MIN, max: 60, key: (req) => String(req.user?._id || req.ip) }),         // per user, mutating calls
};

module.exports = { rateLimit, limiters };
