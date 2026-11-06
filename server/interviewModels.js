// Recruitment Phase 2: interviews, scorecards and offers. Extends the Phase 1 collections (applications, profiles, requisitions); every model carries organizationId.
const mongoose = require('mongoose');
require('./models');
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;
const org = { type: ObjectId, ref: 'Organization', required: true, index: true };

const ROUND_TYPES = ['technical', 'hr', 'managerial', 'custom'];
const PLATFORMS = ['google_meet', 'teams', 'other_link', 'in_person'];
const SCHEDULE_STATUSES = ['pending', 'scheduled', 'completed', 'rescheduled', 'cancelled', 'feedback_pending'];
const RECOMMENDATIONS = ['strong_hire', 'hire', 'hold', 'reject'];
const OFFER_STATUSES = ['draft', 'pending_approval', 'approved', 'sent', 'viewed', 'negotiation_requested', 'accepted', 'declined', 'expired', 'withdrawn'];
const OFFER_OPEN = ['sent', 'viewed', 'negotiation_requested']; // the candidate can still act
const OFFER_LIVE = ['draft', 'pending_approval', 'approved', ...OFFER_OPEN]; // at most one per application

const InterviewRound = mongoose.model('InterviewRound', new Schema({
  organizationId: org,
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ROUND_TYPES, required: true },
  order: { type: Number, default: 0 },
  durationMin: { type: Number, default: 45, min: 10, max: 480 },
  platform: { type: String, enum: PLATFORMS, default: 'google_meet' },
  instructions: String,
  defaultInterviewerIds: [{ type: ObjectId, ref: 'User' }], // the panel pre-filled when this round is scheduled
}, { timestamps: true }).index({ organizationId: 1, requisitionId: 1, order: 1 }));

// The feedback form of a round: criteria and the rating scale
const InterviewScorecard = mongoose.model('InterviewScorecard', new Schema({
  organizationId: org,
  roundId: { type: ObjectId, ref: 'InterviewRound', required: true },
  scaleMax: { type: Number, enum: [4, 5, 10], default: 4 },
  criteria: [{ _id: false, key: String, label: String, description: String }],
}, { timestamps: true }).index({ organizationId: 1, roundId: 1 }, { unique: true }));

const InterviewSchedule = mongoose.model('InterviewSchedule', new Schema({
  organizationId: org,
  applicationId: { type: ObjectId, ref: 'CandidateApplication', required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  roundId: { type: ObjectId, ref: 'InterviewRound', required: true },
  roundName: String, type: String,
  status: { type: String, enum: SCHEDULE_STATUSES, default: 'pending' },
  durationMin: { type: Number, required: true },
  slots: [{ _id: false, start: Date, end: Date }], // times offered to the candidate
  preferredSlot: Date, // chosen by the candidate, not yet confirmed
  start: Date, end: Date, // the booked time
  platform: { type: String, enum: PLATFORMS }, meetingLink: String, linkSource: String, // linkSource: manual | generated
  instructions: String, notes: String, // instructions go to the candidate; notes are internal
  sequence: { type: Number, default: 0 }, // calendar invitation revision
  rescheduleRequest: { reason: String, preferred: String, at: Date },
  cancelledBy: String, cancelReason: String,
  activity: [{ _id: false, at: { type: Date, default: Date.now }, by: String, action: String, detail: String }],
  createdBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true })
  .index({ organizationId: 1, applicationId: 1, createdAt: -1 })
  .index({ organizationId: 1, status: 1, start: 1 }));

// One row per interviewer per schedule. Once a time is booked the row carries it too, and the unique index below makes the same
// interviewer + start time impossible to book twice even when two requests race. (Partially overlapping times are caught by a query.)
const InterviewerAssignment = mongoose.model('InterviewerAssignment', new Schema({
  organizationId: org,
  scheduleId: { type: ObjectId, ref: 'InterviewSchedule', required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['lead', 'panel'], default: 'panel' },
  start: Date, end: Date, booked: { type: Boolean, default: false },
  feedbackSubmitted: { type: Boolean, default: false },
}, { timestamps: true })
  .index({ organizationId: 1, scheduleId: 1, userId: 1 }, { unique: true })
  .index({ organizationId: 1, userId: 1, start: 1 }, { unique: true, partialFilterExpression: { booked: true } }));

const InterviewFeedback = mongoose.model('InterviewFeedback', new Schema({
  organizationId: org,
  scheduleId: { type: ObjectId, ref: 'InterviewSchedule', required: true },
  applicationId: { type: ObjectId, ref: 'CandidateApplication', required: true },
  interviewerId: { type: ObjectId, ref: 'User', required: true }, interviewerName: String,
  ratings: [{ _id: false, key: String, label: String, rating: Number }],
  average: Number, scaleMax: Number,
  strengths: String, weaknesses: String, comments: String,
  recommendation: { type: String, enum: RECOMMENDATIONS, required: true },
  submittedAt: { type: Date, default: Date.now },
}, { timestamps: true }).index({ organizationId: 1, scheduleId: 1, interviewerId: 1 }, { unique: true }).index({ organizationId: 1, applicationId: 1 }));

// ---------- offers ----------
const OfferTemplate = mongoose.model('OfferTemplate', new Schema({
  organizationId: org,
  name: { type: String, required: true, trim: true },
  subject: { type: String, default: 'Offer of employment: {{jobTitle}}' },
  body: { type: String, required: true }, // {{placeholders}} are filled from the offer
  defaultBenefits: [String],
  terms: [{ _id: false, key: String, label: String, default: String }], // "other configured offer terms"
  validityDays: { type: Number, default: 7, min: 1, max: 90 },
  active: { type: Boolean, default: true },
  version: { type: Number, default: 1 }, // bumped on every change; every version is kept in TemplateVersion (Recruitment Phase 4)
}, { timestamps: true }).index({ organizationId: 1, name: 1 }, { unique: true }));

const OfferRecord = mongoose.model('OfferRecord', new Schema({
  organizationId: org,
  applicationId: { type: ObjectId, ref: 'CandidateApplication', required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  requisitionId: { type: ObjectId, ref: 'JobRequisition', required: true },
  templateId: { type: ObjectId, ref: 'OfferTemplate' },
  templateBody: String, templateSubject: String, // snapshot, so a sent letter never changes when the template does
  version: { type: Number, default: 1 },
  status: { type: String, enum: OFFER_STATUSES, default: 'draft' },
  details: {
    candidateName: String, email: String, jobTitle: String, designation: String, department: String, location: String, employmentType: String,
    reportingManager: String, joiningDate: Date, fixedPay: Number, variablePay: { type: Number, default: 0 }, benefits: [String],
    terms: [{ _id: false, key: String, label: String, value: String }],
    salary: [{ _id: false, code: String, name: String, type: { type: String }, monthly: Number, annual: Number }], // CTC table worked out from the configured salary structure for fixedPay (kept with the offer, so a sent letter never changes)
  },
  totalPay: Number,
  budget: { min: Number, max: Number, exceeds: { type: Boolean, default: false } }, // checked against the approved requisition
  validityDays: Number, expiresAt: Date,
  requests: [{ _id: false, kind: { type: String, enum: ['negotiation', 'clarification', 'joining_date'] }, message: String, proposedJoiningDate: Date, at: { type: Date, default: Date.now }, version: Number, resolved: { type: Boolean, default: false } }],
  declineReason: String,
  createdBy: { type: ObjectId, ref: 'User' }, createdByName: String,
  sentAt: Date, sentBy: { type: ObjectId, ref: 'User' }, viewedAt: Date, decidedAt: Date, expiryNotified: Boolean,
}, { timestamps: true })
  .index({ organizationId: 1, applicationId: 1, createdAt: -1 })
  .index({ organizationId: 1, status: 1, expiresAt: 1 }));

const OfferApproval = mongoose.model('OfferApproval', new Schema({
  organizationId: org,
  offerId: { type: ObjectId, ref: 'OfferRecord', required: true },
  version: { type: Number, required: true }, // approvals belong to one version of the terms
  sequence: { type: Number, required: true },
  stage: { type: String, required: true }, // HR | Finance | Leadership
  reason: { type: String, enum: ['standard', 'over_budget'], default: 'standard' },
  approverEmployeeId: { type: ObjectId, ref: 'Employee' }, role: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  decidedBy: { type: ObjectId, ref: 'User' }, decidedByName: String, decidedAt: Date, comments: String,
}, { timestamps: true }).index({ organizationId: 1, offerId: 1, version: 1, sequence: 1 }, { unique: true }));

const OfferSignature = mongoose.model('OfferSignature', new Schema({
  organizationId: org,
  offerId: { type: ObjectId, ref: 'OfferRecord', required: true },
  version: { type: Number, required: true },
  candidateId: { type: ObjectId, ref: 'CandidateProfile', required: true },
  candidateName: String, email: String, // the identity that signed: the verified session email
  method: { type: String, enum: ['typed', 'drawn'], required: true },
  typedName: String, image: String, // image: PNG data URL of a drawn signature
  acceptedAt: { type: Date, default: Date.now },
  ip: String, userAgent: String,
}).index({ organizationId: 1, offerId: 1 }, { unique: true }));

const OfferHistory = mongoose.model('OfferHistory', new Schema({
  organizationId: org,
  offerId: { type: ObjectId, ref: 'OfferRecord', required: true },
  version: Number, action: { type: String, required: true },
  by: String, byUserId: { type: ObjectId, ref: 'User' }, // by: a person's name, "Candidate", or "System"
  detail: String, snapshot: Schema.Types.Mixed, // a revision keeps the terms as they were
  at: { type: Date, default: Date.now },
}).index({ organizationId: 1, offerId: 1, at: 1 }));

module.exports = { InterviewRound, InterviewScorecard, InterviewSchedule, InterviewerAssignment, InterviewFeedback, OfferTemplate, OfferRecord, OfferApproval, OfferSignature, OfferHistory,
  ROUND_TYPES, PLATFORMS, SCHEDULE_STATUSES, RECOMMENDATIONS, OFFER_STATUSES, OFFER_OPEN, OFFER_LIVE };
