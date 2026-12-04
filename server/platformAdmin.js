// Creates (or re-issues access for) a Platform Admin: `npm run platform:admin -- you@company.com "Your Name"`.
// No password is typed or printed; the command prints a one-time set-password link for the Master Admin Console.
// MFA is mandatory: the authenticator QR code appears at the first sign-in. `--reset-mfa` (lost phone) makes it appear again.
const connect = require('../db');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { PlatformAdmin, PlatformSession } = require('./models');
const { token, hash } = require('./crypto');
const { platformUrl } = require('./tenant');

const resetMfa = process.argv.includes('--reset-mfa');
const [email, ...rest] = process.argv.slice(2).filter((a) => a !== '--reset-mfa');
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error('usage: npm run platform:admin -- <email> "<name>"'); process.exit(1); }
connect().then(async () => {
  const admin = (await PlatformAdmin.findOne({ email: email.toLowerCase() })) || new PlatformAdmin({ email, name: rest.join(' ') || 'Platform Admin', passwordHash: 'pending' });
  const t = token();
  admin.passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  admin.resetTokenHash = hash(t); admin.resetExpires = new Date(Date.now() + 72 * 36e5); admin.status = 'active'; admin.failedAttempts = 0; admin.lockUntil = undefined;
  if (resetMfa) { admin.mfaSecretEnc = undefined; admin.mfaEnabledAt = undefined; admin.mfaLastStep = undefined; await PlatformSession.deleteMany({ adminId: admin._id }); }
  await admin.save();
  console.log(`Set the password within 72 hours: ${platformUrl()}/#/reset?token=${t}`);
  process.exit(0);
}).catch((e) => { console.error('failed:', e.message); process.exit(1); });
