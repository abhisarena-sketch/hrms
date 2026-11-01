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

module.exports = { RecruitmentSetting, DocumentCategory, RecruitmentTemplate, TemplateVersion, ConfigHistory, OnboardingConversion, FORMATS, TEMPLATE_KINDS, EMAIL_TYPES };
