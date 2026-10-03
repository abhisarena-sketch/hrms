// Private file store for employee documents. Files live outside the web root (and outside client/dist), encrypted,
// under random keys; only a database record that passed an access check can map a request to a key.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { encryptBuf, decryptBuf } = require('./crypto');

const dir = () => {
  const d = process.env.UPLOAD_DIR || (process.env.NODE_ENV === 'test' ? path.join(os.tmpdir(), 'hrms_test_files') : path.join(__dirname, '..', 'storage'));
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const KEY = /^[0-9a-f]{32}$/;
const file = (key) => { if (!KEY.test(key || '')) throw new Error('bad storage key'); return path.join(dir(), key); };

const put = async (buf) => { const key = crypto.randomBytes(16).toString('hex'); await fs.promises.writeFile(file(key), encryptBuf(buf), { mode: 0o600 }); return key; };
const get = async (key) => decryptBuf(await fs.promises.readFile(file(key)));
const del = (key) => (key ? fs.promises.rm(file(key), { force: true }) : Promise.resolve());

// Type comes from the file's own bytes, never from the name or the client's claim.
const sniff = (b) => {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return ['application/pdf', 'pdf'];
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return ['image/webp', 'webp'];
  return null;
};

module.exports = { put, get, del, sniff, MAX_BYTES: 5 * 1024 * 1024 };
