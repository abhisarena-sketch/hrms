// Query-level tenant isolation. The tenant middleware opens a request context ({ kind: 'tenant', org }) and this global
// Mongoose plugin makes every model that has an `organizationId` path obey it:
//   - queries/aggregates without an organizationId get the context's one added;
//   - a different organizationId (a bug, or a client-supplied value that slipped through) is refused;
//   - new documents are stamped with the context's organization, or refused if they name another.
// Outside a tenant context (platform admin routes, background jobs, seeds, migrations) nothing is added: those paths
// are explicit, and they scope by organizationId themselves.
const { AsyncLocalStorage } = require('async_hooks');
const mongoose = require('mongoose');

const als = new AsyncLocalStorage();
const forbidden = () => Object.assign(new Error('Cross-tenant access refused'), { status: 403 });

const run = (ctx, fn) => als.run(ctx, fn);
const current = () => als.getStore();
const tenantOrg = () => { const c = als.getStore(); return c?.kind === 'tenant' ? String(c.org) : null; };
// Runs fn with no tenant scoping (explicit, greppable escape hatch: session/user lookups that must see other orgs to refuse them).
const system = (fn) => als.run({ kind: 'system' }, async () => await fn()); // awaited inside the context so a returned Query executes unscoped

const READS = ['find', 'findOne', 'countDocuments', 'distinct'];
const WRITES = ['findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany'];

function tenantScope(schema) {
  if (!schema.path('organizationId')) return;
  schema.pre([...READS, ...WRITES], function () {
    const org = tenantOrg();
    if (!org) return;
    const f = this.getFilter();
    if (f.organizationId == null) this.where({ organizationId: org });
    else if (String(f.organizationId) !== org) throw forbidden();
    const u = this.getUpdate?.();
    const set = u && (u.$set?.organizationId ?? u.organizationId ?? u.$setOnInsert?.organizationId);
    if (set != null && String(set) !== org) throw forbidden();
  });
  // module entitlements are re-validated before anything is persisted (ctx.guard is set by modules.js)
  const guard = async () => { await als.getStore()?.guard?.(); };
  schema.pre(['save', 'insertMany', 'bulkWrite', ...WRITES.filter((w) => !['updateOne', 'deleteOne'].includes(w))], guard);
  schema.pre(['updateOne', 'deleteOne'], { document: true, query: true }, guard);
  schema.pre('aggregate', function () {
    const org = tenantOrg();
    if (org) this.pipeline().unshift({ $match: { organizationId: new mongoose.Types.ObjectId(org) } });
  });
  schema.pre('validate', function () {
    const org = tenantOrg();
    if (!org) return;
    if (!this.organizationId) this.organizationId = org;
    else if (String(this.organizationId) !== org) throw forbidden();
  });
  schema.pre('insertMany', function (...args) {
    const org = tenantOrg();
    const docs = args.find(Array.isArray);
    if (!org || !docs) return;
    for (const d of docs) {
      if (!d.organizationId) d.organizationId = org;
      else if (String(d.organizationId) !== org) throw forbidden();
    }
  });
  schema.pre('bulkWrite', function (...args) {
    const org = tenantOrg();
    const ops = args.find(Array.isArray);
    if (!org || !ops) return;
    for (const op of ops) {
      const o = Object.values(op)[0];
      const f = o.filter || o.document;
      if (!f) continue;
      if (f.organizationId == null) f.organizationId = org;
      else if (String(f.organizationId) !== org) throw forbidden();
    }
  });
}

module.exports = { tenantScope, run, current, tenantOrg, system, forbidden };
