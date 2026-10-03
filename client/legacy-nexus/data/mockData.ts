/**
 * Seed data (empty)

 * Current Period: September 2026
 */

import {
  Employee,
  Department,
  Designation,
  OrgLocation,
  Shift,
  AttendanceRecord,
  AttendanceRegularization,
  LeaveApplication,
  LeaveType,
  LeaveBalance,
  AttendanceIntegration,
  SyncRunLog,
  Holiday,
  Notification,
  AuditLog,
  User,
  AttendanceStatusCode
} from '../types/hrms';

export const CURRENT_ORG = {
  id: 'org_default',
  name: '',
  legalName: '',
  cin: '',
  pan: '',
  gstin: '',
  headquarters: '',
  website: '',
  totalEmployees: 0,
  activeLocations: 0,
  foundedYear: 0,
};

export const DEPARTMENTS: Department[] = [];

export const LOCATIONS: OrgLocation[] = [];

export const SHIFTS: Shift[] = [];

export const LEAVE_TYPES: LeaveType[] = [];

export const HOLIDAYS_2026: Holiday[] = [];

export const EMPLOYEES: Employee[] = [];

export const DEMO_USERS: User[] = [];

// Helper to generate monthly attendance for all employees
export function generateInitialAttendance(): AttendanceRecord[] {
  return [];
}

export const INITIAL_LEAVE_BALANCES: LeaveBalance[] = [];

export const INITIAL_LEAVE_APPLICATIONS: LeaveApplication[] = [];

export const INITIAL_REGULARIZATIONS: AttendanceRegularization[] = [];

export const INITIAL_INTEGRATIONS: AttendanceIntegration[] = [];

export const INITIAL_SYNC_LOGS: SyncRunLog[] = [];

export const INITIAL_NOTIFICATIONS: Notification[] = [];

export const INITIAL_AUDIT_LOGS: AuditLog[] = [];
