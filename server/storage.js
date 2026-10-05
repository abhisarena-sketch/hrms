// Private file store for employee documents. Files are encrypted, kept in the database under random keys; only a database record that passed an access check can map a request to a key.
const mongoose = require('mongoose');
const crypto = require('crypto');
const { encryptBuf, decryptBuf } = require('./crypto');

// Stored in MongoDB GridFS (serverless hosts such as Vercel have no persistent disk). Files are encrypted before they are written.
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'files' });
const KEY = /^[0-9a-f]{32}$/;
const name = (key) => { if (!KEY.test(key || '')) throw new Error('bad storage key'); return key; };

const put = async (buf) => {
  const key = crypto.randomBytes(16).toString('hex');
  await new Promise((resolve, reject) => bucket().openUploadStream(key).once('error', reject).once('finish', resolve).end(encryptBuf(buf)));
  return key;
};
const raw = async (key) => { // the encrypted bytes as stored
  const chunks = [];
  try { for await (const c of bucket().openDownloadStreamByName(name(key))) chunks.push(c); } catch (e) { if (e.code === 'ENOENT' || /FileNotFound/.test(e.message)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); throw e; }
  return Buffer.concat(chunks);
};
const get = async (key) => decryptBuf(await raw(key));
const exists = async (key) => !!(await bucket().find({ filename: name(key) }, { limit: 1 }).next());
const del = async (key) => { if (!key) return; for await (const f of bucket().find({ filename: name(key) })) await bucket().delete(f._id); };

// Type comes from the file's own bytes, never from the name or the client's claim.
const sniff = (b) => {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return ['application/pdf', 'pdf'];
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return ['image/webp', 'webp'];
  return null;
};

module.exports = { put, get, raw, exists, del, sniff, MAX_BYTES: 5 * 1024 * 1024 };
