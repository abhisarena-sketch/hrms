// Recruitment Phase 4: HR configuration and candidate-to-employee conversion. Every model carries organizationId (tenant plugin).
// Existing engines are extended, not duplicated: forms/policies/task templates stay in onboardingModels, offer letters in interviewModels, stages in PipelineStage.
const mongoose = require('mongoose');
require('./models');
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;
const org = { type: ObjectId, ref: 'Organization', required: true, index: true };

const FORMATS = ['pdf', 'png', 'jpg', 'webp', 'docx']; // what the shared upload service can recognise (storage.sniff)
const TEMPLATE_KINDS = ['application_form', 'screening_set', 'evaluation_criteria', 'email', 'pipeline'];
const EMAIL_TYPES = ['interview_invitation', 'application_confirmation', 'rejection', 'offer_acceptance', 'onboarding_notification'];

// One row per organization: the master switches and the offer -> CTC mapping.
const RecruitmentSetting = mongoose.model('RecruitmentSetting', new Schema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, unique: true }, // one row per organization
  candidateDocumentUpload: { type: Boolean, default: true }, // master switch for the candidate portal
  allowEarlyJoining: { type: Boolean, default: false },
  ctcMapping: { _id: false, fixedComponent: { type: String, default: '' }, variableComponent: { type: String, default: '' } }, // CTC component codes that receive the offer's fixed / variable pay
}, { timestamps: true }));

const DocumentCategory = mongoose.model('DocumentCategory', new Schema({
  organizationId: org,
  key: { type: String, required: true }, label: { type: String, required: true, trim: true },
  uploadEnabled: { type: Boolean, default: true }, mandatory: { type: Boolean, default: false },
  formats: { type: [String], default: FORMATS }, maxSizeMb: { type: Number, default: 5, min: 0.1, max: 5 },
  multiple: { type: Boolean, default: false }, replacement: { type: Boolean, default: true },
  custom: { type: Boolean, default: false }, active: { type: Boolean, default: true }, order: { type: Number, default: 0 },
}, { timestamps: true }).index({ organizationId: 1, key: 1 }, { unique: true }));

// Configurable content with no home elsewhere: application forms, screening sets, evaluation criteria, e-mail templates and pipelines.
// The row is the working copy; publishing freezes it as TemplateVersion n. Everything that uses a template reads the frozen version.
const RecruitmentTemplate = mongoose.model('RecruitmentTemplate', new Schema({
  organizationId: org,
  kind: { type: String, enum: TEMPLATE_KINDS, required: true }, subtype: String, // subtype: the e-mail type
  key: { type: String, required: true }, name: { type: String, required: true, trim: true },
  departmentIds: [{ type: ObjectId, ref: 'Master' }], // empty = every department
  content: { type: Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ['draft', 'published', 'inactive'], default: 'draft' },
  publishedVersion: { type: Number, default: 0 }, dirty: { type: Boolean, default: false }, // dirty: edited since the last publish
  createdByName: String, updatedByName: String,
}, { timestamps: true }).index({ organizationId: 1, kind: 1, key: 1 }, { unique: true }));

// Immutable. Offers, applications and messages keep pointing at the exact version they used.
const TemplateVersion = mongoose.model('TemplateVersion', new Schema({
  organizationId: org,
  kind: { type: String, required: true }, key: { type: String, required: true }, refId: ObjectId, name: String, subtype: String,
  version: { type: Number, required: true }, content: Schema.Types.Mixed, departmentIds: [ObjectId],
  byName: String, at: { type: Date, default: Date.now },
}).index({ organizationId: 1, kind: 1, key: 1, version: 1 }, { unique: true }));

// Who changed which configuration, what it was and what it became
const ConfigHistory = mongoose.model('ConfigHistory', new Schema({
  organizationId: org,
  area: { type: String, required: true }, action: { type: String, required: true }, refName: String,
  before: Schema.Types.Mixed, after: Schema.Types.Mixed,
  by: { type: ObjectId, ref: 'User' }, byName: String, at: { type: Date, default: Date.now },
}).index({ organizationId: 1, at: -1 }).index({ organizationId: 1, area: 1, at: -1 }));

// The organization's outgoing mail server. The password is stored encrypted and never returned by the API.
const MailSetting = mongoose.model('MailSetting', new Schema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, unique: true },
  enabled: { type: Boolean, default: false },
  host: String, port: { type: Number, default: 587 }, secure: { type: Boolean, default: false }, username: String, passwordEnc: String,
  fromName: String, fromEmail: String, replyTo: String, updatedByName: String,
}, { timestamps: true }));

// Password and sign-in rules. Upper case, lower case and a symbol are always required; the minimum length can only go up from 9.
const SecuritySetting = mongoose.model('SecuritySetting', new Schema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, unique: true },
  minLength: { type: Number, default: 9, min: 9, max: 64 }, requireDigit: { type: Boolean, default: false },
  sessionHours: { type: Number, default: 8, min: 1, max: 24 },
  maxFailedAttempts: { type: Number, default: 5, min: 3, max: 10 }, lockMinutes: { type: Number, default: 15, min: 5, max: 120 },
  updatedByName: String,
}, { timestamps: true }));

// Where open jobs are pushed (the organization's website) and what happened each time
const WebsiteFeed = mongoose.model('WebsiteFeed', new Schema({
  organizationId: { type: ObjectId, ref: 'Organization', required: true, unique: true },
  enabled: { type: Boolean, default: false }, url: String, secretEnc: String,
  lastStatus: String, lastAt: Date, lastError: String, updatedByName: String,
}, { timestamps: true }));
const WebsiteDelivery = mongoose.model('WebsiteDelivery', new Schema({
  organizationId: org, event: String, jobIds: [ObjectId], jobCount: Number, ok: Boolean, httpStatus: Number, error: String, at: { type: Date, default: Date.now },
}).index({ organizationId: 1, at: -1 }));

// One per onboarding case. The unique case index is what makes a second "Mark as Joined" impossible.
const OnboardingConversion = mongoose.model('OnboardingConversion', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  applicationId: { type: ObjectId, ref: 'CandidateApplication', required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  offerId: { type: ObjectId, ref: 'OfferRecord', required: true },
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  status: { type: String, enum: ['in_progress', 'failed', 'completed'], default: 'in_progress' },
  attempts: { type: Number, default: 1 },
  employeeId: { type: ObjectId, ref: 'Employee' }, employeeCode: String,
  officialEmail: String, actualJoiningDate: Date, earlyJoining: { type: Boolean, default: false }, earlyReason: String,
  done: { type: Schema.Types.Mixed, default: {} }, // step -> true; a retry skips what already succeeded
  steps: [{ _id: false, step: String, ok: Boolean, detail: String, at: { type: Date, default: Date.now } }],
  failures: [{ _id: false, step: String, message: String, attempt: Number, at: { type: Date, default: Date.now } }],
  offerComp: { _id: false, fixedPay: Number, variablePay: Number, totalPay: Number, offerVersion: Number },
  ctc: { _id: false, status: { type: String, enum: ['assigned', 'pending_super_admin', 'mapping_required', 'failed'] }, assignmentId: ObjectId, message: String },
  requisition: { _id: false, filled: Number, remaining: Number, status: String },
  by: { type: ObjectId, ref: 'User' }, byName: String, completedAt: Date,
}, { timestamps: true }).index({ organizationId: 1, caseId: 1 }, { unique: true }).index({ organizationId: 1, employeeId: 1 }));

// ---------- Separation settings ----------
// Reasons an employee leaves. `appliesTo` limits a reason to some separation types; empty = all of them.
const SEP_TYPES_ALL = ['resignation', 'retirement', 'termination'];
const SeparationReason = mongoose.model('SeparationReason', new Schema({
  organizationId: org,
  name: { type: String, required: true, trim: true },
  appliesTo: [{ type: String, enum: SEP_TYPES_ALL }],
  active: { type: Boolean, default: true },
  order: { type: Number, default: 0 },
}, { timestamps: true }).index({ organizationId: 1, name: 1 }, { unique: true }));

// A custom separation workflow: its own approval levels, tagged to separation types and/or reasons, and what happens once the
// separation is approved or rejected. The org-wide 'separation' ApprovalWorkflow stays the default when none matches.
const NOTIFY = ['employee', 'reporting_manager', 'hr_manager', 'hr_admins'];
const outcome = { _id: false, notify: [{ type: String, enum: NOTIFY }], message: String };
const SeparationWorkflow = mongoose.model('SeparationWorkflow', new Schema({
  organizationId: org,
  name: { type: String, required: true, trim: true },
  active: { type: Boolean, default: true },
  types: [{ type: String, enum: SEP_TYPES_ALL }], reasonIds: [{ type: ObjectId, ref: 'SeparationReason' }],
  requireApproval: { type: Boolean, default: true }, // false: recorded straight away, as HR-raised retirements are
  levels: [{ _id: false, sequence: Number, approverType: String, role: String, approverId: { type: ObjectId, ref: 'Employee' }, active: { type: Boolean, default: true } }],
  onApproved: { ...outcome, clearance: [{ type: String, enum: ['it', 'finance', 'admin', 'hr'] }] }, // clearance: the departments that must sign off (empty = all four)
  onRejected: outcome,
}, { timestamps: true }).index({ organizationId: 1, name: 1 }, { unique: true }));

// One row per bulk import run (Import Center), for the history list.
const ImportLog = mongoose.model('ImportLog', new Schema({
  organizationId: org,
  type: { type: String, required: true }, fileName: String,
  created: Number, skipped: Number, total: Number,
  byName: String,
}, { timestamps: true }).index({ organizationId: 1, createdAt: -1 }));

module.exports = { SeparationReason, SeparationWorkflow, ImportLog, NOTIFY, SEP_TYPES_ALL, WebsiteFeed, WebsiteDelivery, SecuritySetting, MailSetting, RecruitmentSetting, DocumentCategory, RecruitmentTemplate, TemplateVersion, ConfigHistory, OnboardingConversion, FORMATS, TEMPLATE_KINDS, EMAIL_TYPES };
