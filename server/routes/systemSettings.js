// System-wide settings (Super Admin): the organization's outgoing mail server. The password is encrypted at rest and never sent back.
const express = require('express');
const router = express.Router();
const C = require('../configModels');
const MS = require('../mailSettings');
const H = require('../hiringConfig');
const { limiters } = require('../ratelimit');
const { bad, auth, can } = require('../lib');
const R = require('../recruitment');

router.use(auth, can('systemSettings'), (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const clip = (v, n) => String(v ?? '').trim().slice(0, n);

router.get('/email', async (req, res) => res.json(MS.view(await C.MailSetting.findOne({ organizationId: req.org }))));

router.put('/email', async (req, res) => {
  const b = req.body || {}, e = {};
  const s = (await C.MailSetting.findOne({ organizationId: req.org })) || new C.MailSetting({ organizationId: req.org });
  const before = MS.view(s);
  const d = { enabled: !!b.enabled, host: clip(b.host, 200), port: +b.port || 587, secure: !!b.secure, username: clip(b.username, 200), fromName: clip(b.fromName, 100), fromEmail: clip(b.fromEmail, 200).toLowerCase(), replyTo: clip(b.replyTo, 200).toLowerCase() };
  if (d.enabled || d.host) {
    if (!/^[A-Za-z0-9.-]{3,200}$/.test(d.host)) e.host = 'Enter the mail server host name, for example smtp.example.com';
    if (!Number.isInteger(d.port) || d.port < 1 || d.port > 65535) e.port = 'Enter a port from 1 to 65535';
    if (!R.EMAIL.test(d.fromEmail)) e.fromEmail = 'Enter the address mails are sent from';
  }
  if (d.replyTo && !R.EMAIL.test(d.replyTo)) e.replyTo = 'Enter a valid address';
  if (Object.keys(e).length) throw bad(e);
  s.set(d);
  if (typeof b.password === 'string' && b.password) s.passwordEnc = MS.encrypt(b.password.slice(0, 300)); // blank keeps the saved password
  if (b.clearPassword === true) s.passwordEnc = undefined;
  s.updatedByName = req.user.name;
  await s.save();
  const after = MS.view(s);
  await H.record(req, 'Email', 'Outgoing mail settings changed', undefined, before, after); // view() has no password, so history never holds one
  res.json(after);
});

// Sends one message through the saved settings and reports the server's own answer, so a wrong password or port is visible straight away
router.post('/email/test', async (req, res) => {
  const to = clip(req.body?.to || req.user.email, 200).toLowerCase();
  if (!R.EMAIL.test(to)) throw bad({ to: 'Enter a valid address' });
  const send = await MS.mailerFor(req.org);
  if (!send) throw bad({ host: 'Save the settings and switch sending on first' });
  try { await send({ to, subject: 'HRMS test e-mail', text: 'This is a test message from your HRMS. Your outgoing mail settings work.' }); res.json({ ok: true }); }
  catch (x) { res.status(502).json({ error: `The mail server refused the message: ${clip(x.message, 200)}` }); }
});

// ---------- password and sign-in rules ----------
const SEC = require('../security');
router.get('/security', async (req, res) => res.json(SEC.view(await SEC.get(req.org))));
router.put('/security', async (req, res) => {
  const b = req.body || {}, e = {}, d = {};
  const num = (k, lo, hi, label) => { const n = Number(b[k]); if (!Number.isInteger(n) || n < lo || n > hi) e[k] = `${label}: a whole number from ${lo} to ${hi}`; else d[k] = n; };
  num('minLength', 9, 64, 'Minimum length'); num('sessionHours', 1, 24, 'Session length (hours)'); num('maxFailedAttempts', 3, 10, 'Failed attempts before locking'); num('lockMinutes', 5, 120, 'Lock time (minutes)');
  d.requireDigit = !!b.requireDigit;
  if (Object.keys(e).length) throw bad(e);
  const s = (await C.SecuritySetting.findOne({ organizationId: req.org })) || new C.SecuritySetting({ organizationId: req.org });
  const before = SEC.view(s);
  s.set(d); s.updatedByName = req.user.name; await s.save();
  await H.record(req, 'Security', 'Password and sign-in rules changed', undefined, before, SEC.view(s));
  res.json(SEC.view(s)); // existing passwords and sessions stay valid; the rules apply to new passwords and new sign-ins
});

module.exports = router;
