// Recruitment Phase 3: pre-boarding and onboarding. Every model carries organizationId (tenant plugin). Anchored on a case per accepted offer.
const mongoose = require('mongoose');
require('./models');
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;
const org = { type: ObjectId, ref: 'Organization', required: true, index: true };

const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'email', 'phone', 'select', 'radio', 'checkbox', 'multiselect', 'file', 'repeat'];
const SENSITIVE = ['', 'aadhaar', 'pan', 'bank', 'uan']; // encrypted at rest, masked in every view by default
const ITEM_STATUSES = ['pending', 'submitted', 'under_review', 'verified', 'needs_correction', 'rejected'];
const OWNER_TYPES = ['it', 'facilities', 'reporting_manager', 'hr', 'other'];

const fieldDef = { _id: false, key: String, label: String, type: { type: String, enum: FIELD_TYPES }, required: Boolean, options: [String], sensitive: { type: String, enum: SENSITIVE, default: '' }, help: String, category: String, rules: Schema.Types.Mixed, showIf: Schema.Types.Mixed, // rules: min/max/length/pattern; showIf: show only when another field matches
  fields: [{ _id: false, key: String, label: String, type: { type: String, enum: FIELD_TYPES.filter((t) => !['repeat', 'file'].includes(t)) }, required: Boolean, options: [String] }] }; // fields: the columns of a "repeat" group (family members, experience history)

// A configurable form. The "documents" kind is a checklist of file slots (the Document Upload Center).
const OnboardingForm = mongoose.model('OnboardingForm', new Schema({
  organizationId: org,
  name: { type: String, required: true, trim: true }, description: String,
  kind: { type: String, enum: ['form', 'documents'], default: 'form' },
  sections: [{ _id: false, title: String, fields: [fieldDef] }],
  autoAssign: { type: Boolean, default: true }, // given to every new joiner when their offer is accepted
  version: { type: Number, default: 1 }, // bumped on every change; each version is kept in TemplateVersion
  active: { type: Boolean, default: true }, order: { type: Number, default: 0 },
}, { timestamps: true }).index({ organizationId: 1, name: 1 }, { unique: true }));

const OnboardingCase = mongoose.model('OnboardingCase', new Schema({
  organizationId: org,
  applicationId: { type: ObjectId, ref: 'CandidateApplication', required: true },
  offerId: { type: ObjectId, ref: 'OfferRecord', required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  candidateName: String, email: String, jobTitle: String,
  departmentId: { type: ObjectId, ref: 'Master' }, locationId: { type: ObjectId, ref: 'Master' }, reportingManagerId: { type: ObjectId, ref: 'Employee' },
  joiningDate: { type: Date, required: true },
  acceptedAt: Date,
  employeeId: { type: ObjectId, ref: 'Employee' }, joinedOn: Date, convertedAt: Date, // set by the Day-1 conversion (Recruitment Phase 4)
  startedAt: { type: Date, default: Date.now },
}, { timestamps: true }).index({ organizationId: 1, applicationId: 1 }, { unique: true }).index({ organizationId: 1, joiningDate: 1 }).index({ organizationId: 1, candidateId: 1 }));

const OnboardingSubmission = mongoose.model('OnboardingSubmission', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  formId: { type: ObjectId, ref: 'OnboardingForm', required: true },
  formName: String, kind: String,
  sections: Schema.Types.Mixed, // snapshot of the form as it was when assigned, so later edits to the form never change a submitted one
  data: { type: Schema.Types.Mixed, default: {} }, // everything that is not sensitive
  sensitive: { type: Schema.Types.Mixed, default: {} }, // field key -> AES-256-GCM ciphertext (Aadhaar, PAN, bank account, UAN)
  hints: { type: Schema.Types.Mixed, default: {} }, // field key -> masked text shown instead of the value
  status: { type: String, enum: ITEM_STATUSES, default: 'pending' },
  remarks: String, savedAt: Date, submittedAt: Date, reviewedBy: { type: ObjectId, ref: 'User' }, reviewedAt: Date,
}, { timestamps: true }).index({ organizationId: 1, caseId: 1, formId: 1 }, { unique: true }));

// A file slot (identity proof, payslips...) with every uploaded version kept
const OnboardingDocument = mongoose.model('OnboardingDocument', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  formId: { type: ObjectId, ref: 'OnboardingForm' },
  slotKey: { type: String, required: true }, label: String, category: String, required: { type: Boolean, default: true },
  status: { type: String, enum: ITEM_STATUSES, default: 'pending' }, remarks: String,
  version: { type: Number, default: 0 },
  versions: [{ _id: false, version: Number, additional: Boolean, key: String, name: String, mime: String, size: Number, uploadedAt: Date, status: String, remarks: String, reviewedByName: String, reviewedAt: Date }],
  reviewedBy: { type: ObjectId, ref: 'User' }, reviewedAt: Date,
}, { timestamps: true }).index({ organizationId: 1, caseId: 1, slotKey: 1 }, { unique: true }));

// Append-only log of every HR review decision
const OnboardingVerification = mongoose.model('OnboardingVerification', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  itemType: { type: String, enum: ['form', 'document'], required: true }, itemId: { type: ObjectId, required: true }, itemName: String,
  action: { type: String, enum: ['under_review', 'verified', 'needs_correction', 'rejected'], required: true },
  remarks: String, version: Number,
  by: { type: ObjectId, ref: 'User' }, byName: String, at: { type: Date, default: Date.now },
}).index({ organizationId: 1, caseId: 1, at: 1 }));

const OnboardingPolicy = mongoose.model('OnboardingPolicy', new Schema({
  organizationId: org,
  key: { type: String, required: true }, version: { type: Number, default: 1 }, // a revision is a new row with the next version; acknowledgements point at the exact version
  name: { type: String, required: true, trim: true }, description: String, body: String,
  file: { key: String, name: String, mime: String, size: Number },
  departmentIds: [{ type: ObjectId, ref: 'Master' }], // empty = applies to everyone
  active: { type: Boolean, default: true },
  createdBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true }).index({ organizationId: 1, key: 1, version: 1 }, { unique: true }));

const OnboardingAcknowledgement = mongoose.model('OnboardingAcknowledgement', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  policyId: { type: ObjectId, ref: 'OnboardingPolicy', required: true },
  policyName: String, version: Number,
  candidateName: String, email: String,
  accepted: { type: Boolean, default: true },
  acknowledgedAt: { type: Date, default: Date.now }, ip: String, userAgent: String,
}).index({ organizationId: 1, caseId: 1, policyId: 1 }, { unique: true }));

const OnboardingTaskTemplate = mongoose.model('OnboardingTaskTemplate', new Schema({
  organizationId: org,
  key: { type: String, required: true }, name: { type: String, required: true, trim: true }, description: String,
  ownerType: { type: String, enum: OWNER_TYPES, required: true }, ownerLabel: String, // ownerLabel names an "other" department
  assigneeUserIds: [{ type: ObjectId, ref: 'User' }], // who works this task (IT desk, facilities team...). Reporting manager is resolved per joiner. HR roles can always act.
  dueOffsetDays: { type: Number, default: 0 }, // days from the joining date; negative = before
  dependsOn: [String], // template keys that must be finished first
  mandatory: { type: Boolean, default: true },
  assignedRoles: [String], // everyone holding one of these roles works the task (besides the named users)
  departmentIds: [{ type: ObjectId, ref: 'Master' }], locationIds: [{ type: ObjectId, ref: 'Master' }], workModes: [String], // who it applies to; empty = everyone
  active: { type: Boolean, default: true }, order: { type: Number, default: 0 },
}, { timestamps: true }).index({ organizationId: 1, key: 1 }, { unique: true }));

const OnboardingTask = mongoose.model('OnboardingTask', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  templateId: { type: ObjectId, ref: 'OnboardingTaskTemplate' }, key: String,
  title: { type: String, required: true }, description: String,
  ownerType: { type: String, enum: OWNER_TYPES }, ownerLabel: String,
  assigneeUserIds: [{ type: ObjectId, ref: 'User' }],
  dueOffsetDays: Number, dueDate: Date,
  dependsOn: [{ type: ObjectId, ref: 'OnboardingTask' }],
  mandatory: { type: Boolean, default: true },
  status: { type: String, enum: ['pending', 'completed'], default: 'pending' },
  completedAt: Date, completedBy: { type: ObjectId, ref: 'User' }, completedByName: String, notes: String,
}, { timestamps: true }).index({ organizationId: 1, caseId: 1 }).index({ organizationId: 1, assigneeUserIds: 1, status: 1 }));

const OnboardingWelcomeGuide = mongoose.model('OnboardingWelcomeGuide', new Schema({
  organizationId: org,
  caseId: { type: ObjectId, ref: 'OnboardingCase', required: true },
  reportingTime: String, officeAddress: String, mapUrl: String, workMode: String, dressCode: String,
  schedule: [{ _id: false, time: String, activity: String }],
  hrContact: { name: String, email: String, phone: String }, buddy: { name: String, email: String, phone: String }, reportingManager: { name: String, email: String, phone: String },
  notes: String,
  published: { type: Boolean, default: false }, // shown to the candidate only once HR publishes it
}, { timestamps: true }).index({ organizationId: 1, caseId: 1 }, { unique: true }));

module.exports = { OnboardingForm, OnboardingCase, OnboardingSubmission, OnboardingDocument, OnboardingVerification, OnboardingPolicy, OnboardingAcknowledgement, OnboardingTaskTemplate, OnboardingTask, OnboardingWelcomeGuide,
  FIELD_TYPES, SENSITIVE, ITEM_STATUSES, OWNER_TYPES };
