// Recruitment Foundation collections. Every one carries organizationId, so the tenant plugin in tenantScope.js isolates them like the rest.
const mongoose = require('mongoose');
require('./models'); // registers the tenantScope plugin before any model below is defined
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;
const org = { type: ObjectId, ref: 'Organization', required: true, index: true };

const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'intern', 'temporary'];
const WORK_MODES = ['onsite', 'hybrid', 'remote'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const REQ_STATUSES = ['draft', 'pending_approval', 'approved', 'rejected', 'published', 'on_hold', 'closed'];
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select'];
const QUESTION_TYPES = ['text', 'dropdown', 'yes_no'];
// Seed for the pipeline; a later configuration phase edits the PipelineStage rows rather than this list.
const DEFAULT_STAGES = ['New', 'Shortlisted', 'Screening', 'Interviewing', 'Offered', 'Hired', 'Rejected'];

const JobRequisition = mongoose.model('JobRequisition', new Schema({
  organizationId: org,
  reqId: { type: String, required: true, immutable: true }, // REQ-0001, per organization
  departmentId: { type: ObjectId, ref: 'Master', required: true },
  title: { type: String, required: true, trim: true },
  designationId: { type: ObjectId, ref: 'Master' },
  vacancies: { type: Number, required: true, min: 1 },
  employmentType: { type: String, enum: EMPLOYMENT_TYPES, required: true },
  workMode: { type: String, enum: WORK_MODES, required: true },
  locationId: { type: ObjectId, ref: 'Master' },
  description: { type: String, required: true },
  skills: [String], qualifications: String,
  expMin: { type: Number, min: 0 }, expMax: { type: Number, min: 0 },
  salaryMin: { type: Number, min: 0 }, salaryMax: { type: Number, min: 0 }, // internal budget: never shown on the career page
  hiringReason: { type: String, enum: ['new_role', 'replacement'], required: true },
  replacing: String,
  reportingManagerId: { type: ObjectId, ref: 'Employee' },
  targetJoiningDate: Date,
  priority: { type: String, enum: PRIORITIES, default: 'medium' },
  status: { type: String, enum: REQ_STATUSES, default: 'draft' },
  createdBy: { type: ObjectId, ref: 'User' },
  hiringManagerId: { type: ObjectId, ref: 'User' }, // the user who owns the hire
  recruiterIds: [{ type: ObjectId, ref: 'User' }],
  additionalFields: [{ _id: false, key: String, label: String, type: { type: String, enum: FIELD_TYPES }, required: Boolean, options: [String] }],
  submittedAt: Date, publishedAt: Date, closedAt: Date,
  filled: { type: Number, default: 0 }, // headcount joined so far (Recruitment Phase 4); remaining = vacancies - filled
  hires: [{ _id: false, employeeId: { type: ObjectId, ref: 'Employee' }, applicationId: ObjectId, joinedOn: Date }],
}, { timestamps: true })
  .index({ organizationId: 1, reqId: 1 }, { unique: true })
  .index({ organizationId: 1, status: 1, publishedAt: -1 })
  .index({ organizationId: 1, departmentId: 1 }));

const JobApproval = mongoose.model('JobApproval', new Schema({
  organizationId: org,
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  sequence: { type: Number, required: true },
  stage: { type: String, required: true }, // Department Head | Finance | HR (or the workflow level's label)
  approverEmployeeId: { type: ObjectId, ref: 'Employee' }, role: String, // a named approver, or a role level
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  decidedBy: { type: ObjectId, ref: 'User' }, decidedByName: String, decidedAt: Date, comments: String,
}, { timestamps: true }).index({ organizationId: 1, requisitionId: 1, sequence: 1 }, { unique: true }).index({ organizationId: 1, approverEmployeeId: 1, status: 1 }));

const ScreeningQuestion = mongoose.model('ScreeningQuestion', new Schema({
  organizationId: org,
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  text: { type: String, required: true, trim: true },
  type: { type: String, enum: QUESTION_TYPES, required: true },
  options: [String], // dropdown choices
  required: { type: Boolean, default: false },
  knockout: { type: Boolean, default: false },
  knockoutAnswers: [String], // answers that pass; anything else fails a knockout question
  order: { type: Number, default: 0 },
}, { timestamps: true }).index({ organizationId: 1, requisitionId: 1, order: 1 }));

const PipelineStage = mongoose.model('PipelineStage', new Schema({
  organizationId: org,
  name: { type: String, required: true }, order: { type: Number, required: true },
  kind: { type: String, enum: ['open', 'hired', 'rejected'], default: 'open' },
}).index({ organizationId: 1, name: 1 }, { unique: true }));

const CandidateProfile = mongoose.model('CandidateProfile', new Schema({
  organizationId: org,
  email: { type: String, required: true, lowercase: true, trim: true },
  phone: String, phoneKey: String, // phoneKey = digits only, last 10: what duplicate detection compares
  name: { type: String, required: true, trim: true },
  location: String, source: { type: String, default: 'career_portal' },
  education: [{ _id: false, degree: String, institution: String, year: Number }],
  experience: [{ _id: false, company: String, title: String, from: String, to: String, summary: String }],
  possibleDuplicates: [{ _id: false, profileId: { type: ObjectId, ref: 'CandidateProfile' }, reason: String }],
}, { timestamps: true }).index({ organizationId: 1, email: 1 }, { unique: true }).index({ organizationId: 1, phoneKey: 1 }));

const CandidateApplication = mongoose.model('CandidateApplication', new Schema({
  organizationId: org,
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  stage: { type: String, required: true },
  source: { type: String, default: 'career_portal' },
  answers: [{ _id: false, questionId: ObjectId, question: String, answer: String, knockout: Boolean, passed: Boolean }],
  additional: { type: Schema.Types.Mixed, default: {} },
  education: [{ _id: false, degree: String, institution: String, year: Number }],
  experience: [{ _id: false, company: String, title: String, from: String, to: String, summary: String }],
  portfolioUrl: String, coverNote: String,
  knockoutFailed: { type: Boolean, default: false }, knockoutReasons: [String], // flagged for the recruiter; the application is never deleted
  rejectionReason: String,
  selection: { decision: { type: String, enum: ['select', 'hold', 'reject'] }, note: String, by: { type: ObjectId, ref: 'User' }, byName: String, at: Date }, // Phase 2: the hiring decision after interviews
  employeeId: { type: ObjectId, ref: 'Employee' }, // set when the candidate joins (Recruitment Phase 4)
  formResponse: Schema.Types.Mixed, // the application form as it was when submitted: { key, version, fields, answers }
  communications: [{ _id: false, kind: String, template: String, subject: String, body: String, at: { type: Date, default: Date.now }, delivery: String }],
  appliedAt: { type: Date, default: Date.now }, stageChangedAt: { type: Date, default: Date.now },
}, { timestamps: true })
  .index({ organizationId: 1, requisitionId: 1, candidateId: 1 }, { unique: true })
  .index({ organizationId: 1, requisitionId: 1, stage: 1 })
  .index({ organizationId: 1, candidateId: 1 }));

const CandidateDocument = mongoose.model('CandidateDocument', new Schema({
  organizationId: org,
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  applicationId: { type: ObjectId, ref: 'CandidateApplication' },
  kind: { type: String, enum: ['resume', 'attachment'], default: 'resume' },
  file: { key: String, name: String, mime: String, size: Number },
  replacedAt: Date, // a replaced resume stays on record, flagged
}, { timestamps: true }).index({ organizationId: 1, candidateId: 1 }).index({ organizationId: 1, applicationId: 1 }));

const ApplicationStageHistory = mongoose.model('ApplicationStageHistory', new Schema({
  organizationId: org,
  applicationId: { type: ObjectId, ref: 'CandidateApplication', required: true },
  from: String, to: { type: String, required: true },
  by: { type: ObjectId, ref: 'User' }, byName: String, // empty when the system placed the application (initial "New")
  note: String, at: { type: Date, default: Date.now },
}).index({ organizationId: 1, applicationId: 1, at: 1 }));

// Passwordless candidate access. purpose 'link' = emailed single-use token; 'session' = what the link is exchanged for (httpOnly cookie).
const CandidateAccess = mongoose.model('CandidateAccess', new Schema({
  organizationId: org,
  email: { type: String, required: true, lowercase: true },
  purpose: { type: String, enum: ['link', 'session'], required: true },
  tokenHash: { type: String, required: true, unique: true },
  requisitionId: { type: ObjectId, ref: 'JobRequisition' },
  usedAt: Date,
  expiresAt: { type: Date, expires: 0 },
}, { timestamps: true }).index({ organizationId: 1, email: 1, purpose: 1 }));

// A candidate's sign-up on the careers site. Email is proved by the emailed link (verifiedAt); the same login then covers applying, the offer and onboarding.
const CandidateAccount = mongoose.model('CandidateAccount', new Schema({
  organizationId: org,
  email: { type: String, required: true, lowercase: true, trim: true },
  name: { type: String, required: true },
  passwordHash: { type: String, required: true },
  verifiedAt: Date,
  failedLogins: { type: Number, default: 0 }, lockedUntil: Date,
}, { timestamps: true }).index({ organizationId: 1, email: 1 }, { unique: true }));

module.exports = { JobRequisition, JobApproval, ScreeningQuestion, PipelineStage, CandidateProfile, CandidateApplication, CandidateDocument, ApplicationStageHistory, CandidateAccess, CandidateAccount,
  EMPLOYMENT_TYPES, WORK_MODES, PRIORITIES, REQ_STATUSES, FIELD_TYPES, QUESTION_TYPES, DEFAULT_STAGES };
