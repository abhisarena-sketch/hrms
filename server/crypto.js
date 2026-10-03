const crypto = require('crypto');

const key = () => {
  const k = process.env.ENCRYPTION_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(k)) throw new Error('ENCRYPTION_KEY must be 64 hex chars');
  return Buffer.from(k, 'hex');
};

// AES-256-GCM; stored as iv.tag.ciphertext (base64)
const encrypt = (plain) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
};

const decrypt = (blob) => {
  const [iv, tag, ct] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
};

// Deterministic keyed hash so duplicates can be detected without storing the number (ciphertext is randomised).
const blindIndex = (kind, value) => crypto.createHmac('sha256', crypto.createHmac('sha256', key()).update('blind-index').digest()).update(`${kind}:${value}`).digest('hex');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const token = () => crypto.randomBytes(32).toString('hex');

const maskAadhaar = (last4) => `XXXX XXXX ${last4}`;
const maskPan = (digits) => `XXXXX${digits}X`; // digits = the 4 numeric characters of the PAN

module.exports = { blindIndex, encrypt, decrypt, hash, token, maskAadhaar, maskPan };
