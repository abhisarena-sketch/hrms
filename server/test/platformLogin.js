// Test helper: a Master Admin sign-in is password then authenticator code.
const assert = require('node:assert/strict');
const totp = require('../totp');
const { decrypt } = require('../crypto');
const { PlatformAdmin } = require('../models');

module.exports = async (agent, email, password) => {
  const first = await agent.post('/api/platform/auth/login').send({ email, password });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await PlatformAdmin.updateOne({ email }, { $unset: { mfaLastStep: 1 } }); // several sign-ins inside one 30 s step
  const secret = decrypt((await PlatformAdmin.findOne({ email })).mfaSecretEnc);
  const second = await agent.post('/api/platform/auth/mfa').send({ ticket: first.body.ticket, code: totp.codeAt(secret) });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  return { first: first.body, second: second.body, secret };
};
