// Password and sign-in rules per organization (System Settings > Security). Upper case, lower case and a symbol are always required.
const C = require('./configModels');

const DEFAULTS = { minLength: 9, requireDigit: false, sessionHours: 8, maxFailedAttempts: 5, lockMinutes: 15 };
const get = async (orgId) => ({ ...DEFAULTS, ...((await C.SecuritySetting.findOne({ organizationId: orgId }).lean()) || {}) });
const view = (s) => ({ minLength: s.minLength ?? DEFAULTS.minLength, requireDigit: !!s.requireDigit, sessionHours: s.sessionHours ?? DEFAULTS.sessionHours, maxFailedAttempts: s.maxFailedAttempts ?? DEFAULTS.maxFailedAttempts, lockMinutes: s.lockMinutes ?? DEFAULTS.lockMinutes, updatedByName: s.updatedByName, updatedAt: s.updatedAt });
// '' when the password is acceptable, otherwise the sentence to show
const problem = (pw, p) => {
  const ok = typeof pw === 'string' && pw.length >= p.minLength && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /[^A-Za-z0-9\s]/.test(pw) && (!p.requireDigit || /\d/.test(pw));
  return ok ? '' : `Use at least ${p.minLength} characters with an upper case letter, a lower case letter, a symbol${p.requireDigit ? ' and a number' : ''}`;
};
module.exports = { DEFAULTS, get, view, problem };
