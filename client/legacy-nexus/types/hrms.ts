/**
 * Core HRMS Data Models (MongoDB Schema Aligned)

 */

export type UserRole = 'super_admin' | 'hr_admin' | 'manager' | 'employee';

export interface User {
  _id: string;
  organizationId: string;
  email: string;
  name: string;
  role: UserRole;
  employeeId?: string;
  avatarUrl?: string;
  lastLoginAt: string;
}

export type EmploymentStatus = 'active' | 'probation' | 'notice_period' | 'terminated' | 'resigned';
export type EmploymentType = 'full_time' | 'contract' | 'intern' | 'part_time';
export type Gender = 'male' | 'female' | 'other';
export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';

export interface Employee {
  _id: string;
  organizationId: string;
  employeeId: string; // e.g., 'ACME-1024'
  firstName: string;
  middleName?: string;
  lastName: string;
  preferredName?: string;
  gender: Gender;
  dateOfBirth: string;
  maritalStatus: 'single' | 'married' | 'divorced' | 'widowed';
  bloodGroup: BloodGroup;
  nationality: string;
  personalEmail: string;
  officialEmail: string;
  mobile: string;
  avatarUrl: string;

  // Employment
  dateOfJoining: string;
  confirmationDate?: string;
  employmentStatus: EmploymentStatus;
  employmentType: EmploymentType;
  departmentId: string;
  departmentName: string;
  designationId: string;
  designationTitle: string;
  jobLevel: string; // e.g., 'L4 - Senior'
  reportingManagerId?: string;
  reportingManagerName?: string;
  hrManagerId?: string;
  hrManagerName?: string;
  businessUnit: string;
  locationId: string;
  locationName: string;
  costCenter: string;
  shiftId: string;
  shiftName: string;
  weeklyOff: string[]; // e.g., ['Saturday', 'Sunday']
  probationMonths: number;
  noticePeriodDays: number;
  lastWorkingDate?: string;

  // Contact & Address
  addresses: {
    current: string;
    permanent: string;
    city: string;
    state: string;
    pincode: string;
    country: string;
  };
  emergencyContacts: {
    name: string;
    relationship: string;
    mobile: string;
    address?: string;
  }[];

  // Documents
  documents?: {
    id: string;
    title: string;
    category: 'id_proof' | 'education' | 'offer_letter' | 'relieving';
    fileName: string;
    uploadedAt: string;
  }[];
}

export type AttendanceStatusCode =
  | 'P'   // Present
  | 'A'   // Absent
  | 'HD'  // Half Day
  | 'WO'  // Weekly Off
  | 'H'   // Holiday
  | 'CL'  // Casual Leave
  | 'SL'  // Sick Leave
  | 'EL'  // Earned Leave
  | 'PL'  // Privilege Leave
  | 'LOP' // Loss of Pay
  | 'WFH' // Work From Home
  | 'OD'  // On Duty
  | 'REG' // Regularized
  | 'MP'; // Missing Punch

export interface AttendancePunch {
  _id: string;
  organizationId: string;
  employeeId: string;
  punchTime: string; // ISO string
  type: 'in' | 'out';
  deviceType: 'biometric' | 'web_clock' | 'mobile_gps' | 'sftp';
  deviceId?: string;
  location?: string;
  ipAddress?: string;
  verified: boolean;
}

export interface AttendanceRecord {
  _id: string;
  organizationId: string;
  employeeId: string;
  employeeName: string;
  department: string;
  date: string; // YYYY-MM-DD
  statusCode: AttendanceStatusCode;
  checkIn?: string; // HH:mm
  checkOut?: string; // HH:mm
  workingHours: number; // e.g., 8.5
  breakMinutes: number;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  overtimeMinutes: number;
  shiftId: string;
  shiftName: string;
  source: 'biometric' | 'web' | 'regularized' | 'system';
  notes?: string;
  punches: AttendancePunch[];
}

export type RegularizationStatus = 'pending' | 'approved' | 'rejected' | 'sent_back';

export interface AttendanceRegularization {
  _id: string;
  organizationId: string;
  employeeId: string;
  employeeName: string;
  department: string;
  date: string; // YYYY-MM-DD
  originalCheckIn?: string;
  originalCheckOut?: string;
  requestedCheckIn: string;
  requestedCheckOut: string;
  reason: string;
  supportingDocName?: string;
  status: RegularizationStatus;
  appliedAt: string;
  approvalHistory: {
    approverRole: string;
    approverName: string;
    status: RegularizationStatus;
    comment?: string;
    timestamp: string;
  }[];
}

export type LeaveTypeCode = 'CL' | 'SL' | 'EL' | 'PL' | 'COMP_OFF' | 'OPT_HOLIDAY' | 'MATERNITY' | 'PATERNITY' | 'BEREAVEMENT' | 'LOP';

export interface LeaveType {
  code: LeaveTypeCode;
  name: string;
  totalPerYear: number;
  description: string;
  carryForwardAllowed: boolean;
  requiresDocumentAfterDays: number;
}

export interface LeaveBalance {
  employeeId: string;
  leaveTypeCode: LeaveTypeCode;
  leaveTypeName: string;
  available: number;
  used: number;
  pending: number;
  accrued: number;
  carryForward: number;
}

export type LeaveApplicationStatus = 'pending' | 'approved' | 'rejected' | 'sent_back' | 'cancelled';

export interface LeaveApplication {
  _id: string;
  organizationId: string;
  employeeId: string;
  employeeName: string;
  department: string;
  leaveTypeCode: LeaveTypeCode;
  leaveTypeName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isHalfDay: boolean;
  halfDaySession?: 'first_half' | 'second_half';
  totalDays: number;
  workingDays: number;
  reason: string;
  supportingDocName?: string;
  status: LeaveApplicationStatus;
  appliedAt: string;
  managerComment?: string;
  approverName?: string;
  decidedAt?: string;
}

export interface Shift {
  _id: string;
  organizationId: string;
  name: string;
  code: string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  breakMinutes: number;
  gracePeriodMinutes: number;
  minimumHoursForFullDay: number;
  minimumHoursForHalfDay: number;
  weeklyOff: string[];
  isOvernight: boolean;
  assignedCount: number;
}

export type IntegrationType = 'api' | 'sql_db' | 'sftp';
export type IntegrationStatus = 'connected' | 'syncing' | 'failed' | 'paused' | 'draft';

export interface AttendanceIntegration {
  _id: string;
  organizationId: string;
  name: string;
  vendor: 'eSSL Biometric' | 'ZKTeco' | 'Matrix COSEC' | 'Generic REST API' | 'MySQL Attendance DB' | 'SQL Server' | 'SFTP CSV Import';
  type: IntegrationType;
  status: IntegrationStatus;
  lastSuccessfulSync?: string;
  lastAttemptedSync?: string;
  syncSchedule: 'every_5_mins' | 'every_15_mins' | 'hourly' | 'daily';
  stats: {
    recordsReceived: number;
    imported: number;
    rejected: number;
    duplicate: number;
    unmapped: number;
    errors: number;
  };
  config: {
    endpointUrl?: string;
    apiKey?: string;
    dbHost?: string;
    dbPort?: number;
    dbName?: string;
    sftpHost?: string;
    sftpPath?: string;
    timezone: string;
    fieldMapping: {
      sourceEmpId: string;
      sourceTimestamp: string;
      sourcePunchType: string;
      sourceDeviceId: string;
    };
  };
}

export interface SyncRunLog {
  _id: string;
  integrationId: string;
  timestamp: string;
  status: 'success' | 'warning' | 'error';
  totalRead: number;
  processed: number;
  failed: number;
  message: string;
  rawSample?: string;
}

export interface Notification {
  _id: string;
  organizationId: string;
  userId: string;
  title: string;
  message: string;
  type: 'leave' | 'attendance' | 'regularization' | 'system' | 'report';
  timestamp: string;
  read: boolean;
  link?: string;
}

export interface AuditLog {
  _id: string;
  organizationId: string;
  timestamp: string;
  userName: string;
  userEmail: string;
  action: string;
  module: 'Employee' | 'Attendance' | 'Leave' | 'Shift' | 'Integration' | 'Settings';
  entity: string;
  previousValue?: string;
  newValue?: string;
  ipAddress: string;
  status: 'success' | 'warning' | 'failed';
}

export interface Holiday {
  _id: string;
  name: string;
  date: string; // YYYY-MM-DD
  dayOfWeek: string;
  type: 'mandatory' | 'optional';
  locations: string[]; // e.g. ['All'] or ['Gurugram', 'Bengaluru']
}

export interface Department {
  _id: string;
  name: string;
  code: string;
  headName: string;
  employeeCount: number;
}

export interface Designation {
  _id: string;
  title: string;
  department: string;
  level: string;
}

export interface OrgLocation {
  _id: string;
  name: string;
  state: string;
  city: string;
  address: string;
  isHq: boolean;
  employeeCount: number;
}
