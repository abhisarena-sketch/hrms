// Agents: one row per instruction a Super Admin gives an agent. It is the conversation state (clarification / awaiting confirmation)
// and the audit trail (what was asked, what was recognised, what was proposed, who confirmed, what happened). Tenant plugin applies via organizationId.
const mongoose = require('mongoose');
require('./models');
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;

const AGENT_STATUSES = ['clarification', 'rejected', 'awaiting_confirmation', 'executing', 'executed', 'failed', 'cancelled', 'expired'];
const AgentExecution = mongoose.model('AgentExecution', (() => {
  const s = new Schema({
    organizationId: { type: ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: ObjectId, ref: 'User', required: true }, userName: String,
    agentId: { type: String, required: true },
    instruction: String,                      // as typed, with PAN / Aadhaar / long account-like numbers masked
    commandId: String, commandName: String,
    params: Schema.Types.Mixed,               // the structured parameters the interpreter extracted
    status: { type: String, enum: AGENT_STATUSES, required: true },
    clarification: Schema.Types.Mixed,        // { kind: 'param' | 'command', param?, question, options? }
    plan: Schema.Types.Mixed,                 // { summary, details, warnings, errors } shown before confirmation
    confirmation: { _id: false, byId: ObjectId, byName: String, at: Date },
    expiresAt: Date,
    result: Schema.Types.Mixed,               // what executing returned (aggregates and codes only, never personal identifiers)
    affected: [Schema.Types.Mixed],           // [{ kind, ref }] configuration or payroll records touched
    before: Schema.Types.Mixed, after: Schema.Types.Mixed, // configuration snapshots: the version history of a change made by an agent
    problems: [String],
    events: [{ _id: false, at: Date, status: String, note: String }],
    executedAt: Date,
  }, { timestamps: true });
  s.index({ organizationId: 1, agentId: 1, createdAt: -1 });
  s.index({ organizationId: 1, userId: 1, createdAt: -1 });
  return s;
})(), 'agent_executions');

module.exports = { AgentExecution, AGENT_STATUSES };
