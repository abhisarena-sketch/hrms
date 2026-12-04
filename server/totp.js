// TOTP (RFC 6238, SHA-1, 6 digits, 30 s) for Master Admin MFA. Works with Google/Microsoft Authenticator, Authy, 1Password.
const crypto = require('crypto');

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newSecret = () => Array.from(crypto.randomBytes(32), (b) => ALPHA[b % 32]).join('');
const decode = (s) => {
  let bits = '';
  for (const c of s) bits += ALPHA.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
};
const stepNow = () => Math.floor(Date.now() / 30000);
const codeAt = (secret, step = stepNow()) => {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
};
// The matched time step (one step of clock drift either way), or null. Steps up to `after` are refused so a code works once.
const verify = (secret, code, after = 0) => {
  const now = stepNow();
  return [now - 1, now, now + 1].find((s) => s > after && crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(String(code).padEnd(6).slice(0, 6)))) ?? null;
};
const uri = (secret, email, issuer = 'Roy Legal HRMS Console') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;

module.exports = { newSecret, codeAt, verify, uri, stepNow };
