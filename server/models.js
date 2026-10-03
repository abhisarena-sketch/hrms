const mongoose = require('mongoose');
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;
const org = { type: ObjectId, ref: 'Organization', required: true, index: true };

const Organization = mongoose.model('Organization', new Schema({
  name: { type: String, required: true },
  code: { type: String, required: true, unique: true },
  country: String, currency: String, timezone: String, logo: String,
}, { timestamps: true }));

// Atomic per-org sequence (employee IDs)
const Counter = mongoose.model('Counter', new Schema({ _id: String, seq: { type: Number, default: 0 } }));

const User = mongoose.model('User', new Schema({
  organizationId: org,
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['super_admin', 'hr_admin', 'manager', 'employee'], required: true },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
  isPrimary: { type: Boolean, default: false },
  employeeId: { type: ObjectId, ref: 'Employee' },
  lastLoginAt: Date,
  failedAttempts: { type: Number, default: 0 },
  lockUntil: Date,
  resetTokenHash: String,
  resetExpires: Date,
}, { timestamps: true }));

const Session = mongoose.model('Session', new Schema({
  tokenHash: { type: String, unique: true },
  userId: { type: ObjectId, ref: 'User', index: true },
  mode: { type: String, enum: ['admin', 'employee'], default: 'admin' },
  expiresAt: { type: Date, expires: 0 },
}));

// kind: department | designation | location | businessUnit | employeeType
const Master = mongoose.model('Master', (() => {
  const s = new Schema({
    organizationId: org,
    kind: { type: String, required: true, enum: ['department', 'designation', 'location', 'businessUnit', 'employeeType'] },
    name: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
  }, { timestamps: true });
  s.index({ organizationId: 1, kind: 1, name: 1 }, { unique: true });
  return s;
})());

const empRef = (kind) => ({ type: ObjectId, ref: 'Master' });
const Employee = mongoose.model('Employee', (() => {
  const s = new Schema({
    organizationId: org,
    employeeId: { type: String, required: true, immutable: true },
    profilePicture: String,
    firstName: { type: String, required: true, trim: true },
    middleName: String,
    lastName: { type: String, required: true, trim: true },
    preferredName: String,
    dateOfBirth: Date,
    gender: { type: String, enum: ['male', 'female', 'other'] },
    officialEmail: { type: String, required: true, lowercase: true, trim: true },
    personalEmail: { type: String, lowercase: true, trim: true },
    mobile: String,
    dateOfJoining: { type: Date, required: true },
    confirmationDate: Date,
    employmentStatus: { type: String, enum: ['active', 'probation', 'notice_period', 'resigned', 'terminated', 'inactive'], default: 'active' },
    employeeTypeId: empRef(), departmentId: empRef(), designationId: empRef(), locationId: empRef(), businessUnitId: empRef(),
    reportingManagerId: { type: ObjectId, ref: 'Employee' },
    hrManagerId: { type: ObjectId, ref: 'Employee' },
    currentAddress: String, permanentAddress: String,
    emergencyContactName: String, emergencyContactRelationship: String, emergencyContactPhone: String,
    // Aadhaar/PAN: only ciphertext + a non-secret display hint are stored
    aadhaarEnc: String, aadhaarHint: String, // hint = last 4 digits
    panEnc: String, panHint: String,         // hint = the 4 digits in the middle
    aadhaarIdx: String, panIdx: String, // HMAC blind indexes: enforce one Aadhaar/PAN per employee per org
    searchText: { type: String, index: true },
  }, { timestamps: true });
  s.index({ organizationId: 1, employeeId: 1 }, { unique: true });
  s.index({ organizationId: 1, officialEmail: 1 }, { unique: true });
  for (const f of ['aadhaarIdx', 'panIdx']) s.index({ organizationId: 1, [f]: 1 }, { unique: true, partialFilterExpression: { [f]: { $type: 'string' } } });
  s.pre('validate', function () {
    this.searchText = [this.employeeId, this.firstName, this.middleName, this.lastName, this.preferredName, this.officialEmail].filter(Boolean).join(' ').toLowerCase();
  });
  return s;
})());

const PreviousEmployment = mongoose.model('PreviousEmployment', new Schema({
  organizationId: org,
  employee: { type: ObjectId, ref: 'Employee', required: true, index: true },
  employeeCode: { type: String, required: true },
  employer: { type: String, required: true, trim: true },
  designation: String, employmentType: String,
  dateOfJoining: Date, dateOfLeaving: Date,
  lastDrawnSalary: Number, reasonForLeaving: String, location: String,
  previousEmployeeId: String, contactPerson: String, contactPhone: String, contactEmail: String, notes: String,
}, { timestamps: true }));

// Audit entries carry no free-form values: `detail` is built from field *names* only.
const AuditLog = mongoose.model('AuditLog', new Schema({
  organizationId: org,
  userId: ObjectId, userName: String,
  employeeId: ObjectId, employeeCode: String, employeeName: String,
  action: { type: String, required: true },
  detail: String,
  at: { type: Date, default: Date.now, index: true },
}));

const Notification = mongoose.model('Notification', new Schema({
  organizationId: org,
  userId: { type: ObjectId, index: true }, // null = visible to all admins
  audience: { type: String, enum: ['admins', 'user'], default: 'user' },
  title: String, message: String, read: { type: Boolean, default: false },
  at: { type: Date, default: Date.now },
}));

module.exports = { Organization, Counter, User, Session, Master, Employee, PreviousEmployment, AuditLog, Notification };
