// Per-organization outgoing mail. A configured, enabled server wins; otherwise callers fall back to the platform default (SMTP_URL).
const C = require('./configModels');
const { encrypt, decrypt } = require('./crypto');

const cache = new Map(); // orgId -> { stamp, send }
const build = (s) => {
  const t = require('nodemailer').createTransport({ host: s.host, port: s.port, secure: s.secure, auth: s.username ? { user: s.username, pass: s.passwordEnc ? decrypt(s.passwordEnc) : '' } : undefined, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
  const from = s.fromName ? `${s.fromName} <${s.fromEmail}>` : s.fromEmail;
  return (m) => t.sendMail({ from, replyTo: s.replyTo || undefined, ...m });
};
const mailerFor = async (orgId) => {
  const s = await C.MailSetting.findOne({ organizationId: orgId });
  if (!s?.enabled || !s.host || !s.fromEmail) { cache.delete(String(orgId)); return null; }
  const stamp = +s.updatedAt, hit = cache.get(String(orgId));
  if (hit?.stamp === stamp) return hit.send;
  const send = build(s);
  cache.set(String(orgId), { stamp, send });
  return send;
};
const view = (s) => ({ enabled: !!s?.enabled, host: s?.host || '', port: s?.port || 587, secure: !!s?.secure, username: s?.username || '', passwordSet: !!s?.passwordEnc, fromName: s?.fromName || '', fromEmail: s?.fromEmail || '', replyTo: s?.replyTo || '', updatedAt: s?.updatedAt, updatedByName: s?.updatedByName });
module.exports = { mailerFor, view, encrypt, build };
