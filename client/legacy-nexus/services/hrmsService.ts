/**
 * HRMS Enterprise Business Logic & Data Service Layer
 * Designed to seamlessly interface with MongoDB Atlas APIs / REST backend in production
 */

import {
  Employee,
  AttendanceRecord,
  AttendanceRegularization,
  LeaveApplication,
  LeaveBalance,
  Shift,
  AttendanceIntegration,
  SyncRunLog,
  Notification,
  AuditLog,
  Holiday,
  AttendanceStatusCode
} from '../types/hrms';
import {
  CURRENT_ORG,
  EMPLOYEES,
  DEPARTMENTS,
  LOCATIONS,
  SHIFTS,
  LEAVE_TYPES,
  HOLIDAYS_2026,
  generateInitialAttendance,
  INITIAL_LEAVE_BALANCES,
  INITIAL_LEAVE_APPLICATIONS,
  INITIAL_REGULARIZATIONS,
  INITIAL_INTEGRATIONS,
  INITIAL_SYNC_LOGS,
  INITIAL_NOTIFICATIONS,
  INITIAL_AUDIT_LOGS
} from '../data/mockData';

class HRMSService {
  private employees: Employee[] = [...EMPLOYEES];
  private attendanceRecords: AttendanceRecord[] = generateInitialAttendance();
  private regularizations: AttendanceRegularization[] = [...INITIAL_REGULARIZATIONS];
  private leaveBalances: LeaveBalance[] = [...INITIAL_LEAVE_BALANCES];
  private leaveApplications: LeaveApplication[] = [...INITIAL_LEAVE_APPLICATIONS];
  private shifts: Shift[] = [...SHIFTS];
  private integrations: AttendanceIntegration[] = [...INITIAL_INTEGRATIONS];
  private syncLogs: SyncRunLog[] = [...INITIAL_SYNC_LOGS];
  private notifications: Notification[] = [...INITIAL_NOTIFICATIONS];
  private auditLogs: AuditLog[] = [...INITIAL_AUDIT_LOGS];
  private holidays: Holiday[] = [...HOLIDAYS_2026];

  private listeners: Set<() => void> = new Set();

  public ready: Promise<void>;

  constructor() {
    this.ready = this.loadState();
  }

  private snapshot() {
    return {
      employees: this.employees,
      attendanceRecords: this.attendanceRecords,
      regularizations: this.regularizations,
      leaveApplications: this.leaveApplications,
      leaveBalances: this.leaveBalances,
      integrations: this.integrations,
      notifications: this.notifications,
      auditLogs: this.auditLogs,
      shifts: this.shifts
    };
  }

  private async loadState() {
    try {
      const res = await fetch('/api/state');
      const stored = await res.json();
      Object.assign(this, Object.fromEntries(Object.entries(stored).filter(([k, v]) => k in this.snapshot() && Array.isArray(v) && v.length)));
      if (Object.keys(stored).length === 0) this.persist(); // first run: seed Mongo with defaults
    } catch {
      // backend unreachable: run on in-memory defaults
    }
  }

  private persist() {
    fetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(this.snapshot())
    }).catch(() => {});
  }

  private saveState() {
    this.persist();
    this.notify();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  public resetToDefaults() {
    this.employees = [...EMPLOYEES];
    this.attendanceRecords = generateInitialAttendance();
    this.regularizations = [...INITIAL_REGULARIZATIONS];
    this.leaveBalances = [...INITIAL_LEAVE_BALANCES];
    this.leaveApplications = [...INITIAL_LEAVE_APPLICATIONS];
    this.shifts = [...SHIFTS];
    this.integrations = [...INITIAL_INTEGRATIONS];
    this.syncLogs = [...INITIAL_SYNC_LOGS];
    this.notifications = [...INITIAL_NOTIFICATIONS];
    this.auditLogs = [...INITIAL_AUDIT_LOGS];
    this.saveState();
  }

  // --- Employees ---
  public async getEmployees(): Promise<Employee[]> {
    return [...this.employees];
  }

  public async getEmployeeById(id: string): Promise<Employee | undefined> {
    return this.employees.find((e) => e._id === id || e.employeeId === id);
  }

  public async createEmployee(newEmp: Omit<Employee, '_id'>): Promise<Employee> {
    const created: Employee = {
      ...newEmp,
      _id: `emp_${Date.now()}`,
      organizationId: CURRENT_ORG.id
    };
    this.employees.unshift(created);
    this.addAudit({
      userName: '',
      userEmail: '',
      action: 'Employee Added',
      module: 'Employee',
      entity: `${created.employeeId} (${created.firstName} ${created.lastName})`,
      newValue: `Department: ${created.departmentName}, Role: ${created.designationTitle}`,
      ipAddress: '',
      status: 'success'
    });
    this.saveState();
    return created;
  }

  // --- Organization & Master Data ---
  public getDepartments() {
    return DEPARTMENTS;
  }

  public getLocations() {
    return LOCATIONS;
  }

  public getShifts() {
    return this.shifts;
  }

  public getLeaveTypes() {
    return LEAVE_TYPES;
  }

  public getHolidays() {
    return this.holidays;
  }

  // --- Attendance ---
  public async getAttendanceRecords(filter?: { employeeId?: string; date?: string; month?: string }): Promise<AttendanceRecord[]> {
    let result = [...this.attendanceRecords];
    if (filter?.employeeId) {
      result = result.filter((r) => r.employeeId === filter.employeeId);
    }
    if (filter?.date) {
      result = result.filter((r) => r.date === filter.date);
    }
    if (filter?.month) {
      result = result.filter((r) => r.date.startsWith(filter.month!));
    }
    return result;
  }

  public async getTodayAttendanceForEmployee(empId: string): Promise<AttendanceRecord | undefined> {
    const today = '2026-09-29';
    return this.attendanceRecords.find((r) => r.employeeId === empId && r.date === today);
  }

  public async performPunch(empId: string, type: 'in' | 'out'): Promise<AttendanceRecord> {
    const today = '2026-09-29';
    const emp = this.employees.find((e) => e.employeeId === empId || e._id === empId);
    const empName = emp ? `${emp.firstName} ${emp.lastName}` : 'Employee';
    const dept = emp ? emp.departmentName : '';

    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

    let record = this.attendanceRecords.find((r) => r.employeeId === empId && r.date === today);
    if (!record) {
      record = {
        _id: `att_${empId}_${today}`,
        organizationId: CURRENT_ORG.id,
        employeeId: empId,
        employeeName: empName,
        department: dept,
        date: today,
        statusCode: 'P',
        checkIn: timeStr,
        workingHours: 0,
        breakMinutes: 0,
        lateMinutes: 0,
        earlyDepartureMinutes: 0,
        overtimeMinutes: 0,
        shiftId: '',
        shiftName: '',
        source: 'web',
        punches: []
      };
      this.attendanceRecords.unshift(record);
    }

    if (type === 'in') {
      record.checkIn = timeStr;
      record.statusCode = 'P';
      record.punches.push({
        _id: `punch_web_${Date.now()}`,
        organizationId: CURRENT_ORG.id,
        employeeId: empId,
        punchTime: `${today}T${timeStr}:00Z`,
        type: 'in',
        deviceType: 'web_clock',
        location: 'Web Clock-in Portal',
        verified: true
      });
    } else {
      record.checkOut = timeStr;
      if (record.checkIn) {
        const [inH, inM] = record.checkIn.split(':').map(Number);
        const [outH, outM] = timeStr.split(':').map(Number);
        const totalMinutes = (outH * 60 + outM) - (inH * 60 + inM);
        record.workingHours = Math.max(0.5, Number((totalMinutes / 60).toFixed(1)));
      }
      record.punches.push({
        _id: `punch_web_${Date.now()}`,
        organizationId: CURRENT_ORG.id,
        employeeId: empId,
        punchTime: `${today}T${timeStr}:00Z`,
        type: 'out',
        deviceType: 'web_clock',
        location: 'Web Clock-in Portal',
        verified: true
      });
    }

    this.addAudit({
      userName: empName,
      userEmail: emp?.officialEmail || '',
      action: type === 'in' ? 'Check-In Recorded' : 'Check-Out Recorded',
      module: 'Attendance',
      entity: `${empId} Punch Event`,
      newValue: `${type.toUpperCase()} at ${timeStr}`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return { ...record };
  }

  // --- Regularizations ---
  public async getRegularizations(): Promise<AttendanceRegularization[]> {
    return [...this.regularizations];
  }

  public async applyRegularization(req: {
    employeeId: string;
    date: string;
    requestedCheckIn: string;
    requestedCheckOut: string;
    reason: string;
    supportingDocName?: string;
  }): Promise<AttendanceRegularization> {
    const emp = this.employees.find((e) => e.employeeId === req.employeeId);
    const existingRecord = this.attendanceRecords.find((r) => r.employeeId === req.employeeId && r.date === req.date);

    const newReg: AttendanceRegularization = {
      _id: `reg_${Date.now()}`,
      organizationId: CURRENT_ORG.id,
      employeeId: req.employeeId,
      employeeName: emp ? `${emp.firstName} ${emp.lastName}` : req.employeeId,
      department: emp?.departmentName || '',
      date: req.date,
      originalCheckIn: existingRecord?.checkIn,
      originalCheckOut: existingRecord?.checkOut,
      requestedCheckIn: req.requestedCheckIn,
      requestedCheckOut: req.requestedCheckOut,
      reason: req.reason,
      supportingDocName: req.supportingDocName || 'Attachment_Punch_Evidence.pdf',
      status: 'pending',
      appliedAt: new Date().toISOString(),
      approvalHistory: [
        {
          approverRole: 'Employee',
          approverName: emp ? `${emp.firstName} ${emp.lastName}` : 'Employee',
          status: 'pending',
          comment: req.reason,
          timestamp: new Date().toISOString()
        }
      ]
    };

    this.regularizations.unshift(newReg);

    this.notifications.unshift({
      _id: `notif_${Date.now()}`,
      organizationId: CURRENT_ORG.id,
      userId: 'user_admin',
      title: 'New Regularization Submitted',
      message: `${newReg.employeeName} submitted attendance regularization for ${newReg.date}`,
      type: 'regularization',
      timestamp: 'Just now',
      read: false,
      link: 'regularization'
    });

    this.addAudit({
      userName: newReg.employeeName,
      userEmail: emp?.officialEmail || '',
      action: 'Attendance Regularization Requested',
      module: 'Attendance',
      entity: `${newReg.employeeId} on ${newReg.date}`,
      newValue: `Requested In: ${newReg.requestedCheckIn}, Out: ${newReg.requestedCheckOut}`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return newReg;
  }

  public async decideRegularization(
    id: string,
    decision: 'approved' | 'rejected' | 'sent_back',
    comment: string,
    decidedByName: string,
    decidedByRole: string
  ): Promise<AttendanceRegularization> {
    const reg = this.regularizations.find((r) => r._id === id);
    if (!reg) throw new Error('Regularization request not found');

    reg.status = decision;
    reg.approvalHistory.push({
      approverRole: decidedByRole,
      approverName: decidedByName,
      status: decision,
      comment: comment || `Status updated to ${decision}`,
      timestamp: new Date().toISOString()
    });

    if (decision === 'approved') {
      // Update the actual attendance record
      let record = this.attendanceRecords.find((r) => r.employeeId === reg.employeeId && r.date === reg.date);
      if (record) {
        record.checkIn = reg.requestedCheckIn;
        record.checkOut = reg.requestedCheckOut;
        record.statusCode = 'REG';
        record.lateMinutes = 0;
        record.source = 'regularized';
        // recalculate hours
        const [inH, inM] = reg.requestedCheckIn.split(':').map(Number);
        const [outH, outM] = reg.requestedCheckOut.split(':').map(Number);
        record.workingHours = Number((Math.max(0, (outH * 60 + outM) - (inH * 60 + inM) - 60) / 60).toFixed(1));
      }
    }

    this.addAudit({
      userName: decidedByName,
      userEmail: '',
      action: `Regularization ${decision.toUpperCase()}`,
      module: 'Attendance',
      entity: `Regularization #${reg._id} for ${reg.employeeName}`,
      newValue: `Decision: ${decision} (${comment})`,
      ipAddress: '',
      status: 'success'
    });

    this.notifications.unshift({
      _id: `notif_${Date.now()}`,
      organizationId: CURRENT_ORG.id,
      userId: 'user_emp',
      title: `Regularization ${decision === 'approved' ? 'Approved' : 'Updated'}`,
      message: `Your request for ${reg.date} has been ${decision} by ${decidedByName}`,
      type: 'regularization',
      timestamp: 'Just now',
      read: false,
      link: 'my-attendance'
    });

    this.saveState();
    return { ...reg };
  }

  // --- Leave Management ---
  public async getLeaveBalances(employeeId?: string): Promise<LeaveBalance[]> {
    if (employeeId) {
      const filtered = this.leaveBalances.filter((b) => b.employeeId === employeeId);
      if (filtered.length > 0) return filtered;
      // return default simulated balances for other employees
      return LEAVE_TYPES.map((lt) => ({
        employeeId,
        leaveTypeCode: lt.code,
        leaveTypeName: lt.name,
        available: Math.floor(lt.totalPerYear * 0.6),
        used: Math.floor(lt.totalPerYear * 0.4),
        pending: 0,
        accrued: lt.totalPerYear,
        carryForward: lt.carryForwardAllowed ? 2 : 0
      }));
    }
    return [...this.leaveBalances];
  }

  public async getLeaveApplications(): Promise<LeaveApplication[]> {
    return [...this.leaveApplications];
  }

  public calculateWorkingDays(startDate: string, endDate: string, isHalfDay: boolean): number {
    if (isHalfDay) return 0.5;

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (start > end) return 0;

    let count = 0;
    const cur = new Date(start);
    while (cur <= end) {
      const dayOfWeek = cur.getDay(); // 0 is Sun, 6 is Sat
      const dateStr = cur.toISOString().split('T')[0];
      const isHoliday = this.holidays.some((h) => h.date === dateStr);

      if (dayOfWeek !== 0 && dayOfWeek !== 6 && !isHoliday) {
        count++;
      }
      cur.setDate(cur.getDate() + 1);
    }
    return count;
  }

  public async applyLeave(req: {
    employeeId: string;
    leaveTypeCode: any;
    startDate: string;
    endDate: string;
    isHalfDay: boolean;
    halfDaySession?: 'first_half' | 'second_half';
    reason: string;
    supportingDocName?: string;
  }): Promise<LeaveApplication> {
    const emp = this.employees.find((e) => e.employeeId === req.employeeId);
    const leaveType = LEAVE_TYPES.find((lt) => lt.code === req.leaveTypeCode);
    const workingDays = this.calculateWorkingDays(req.startDate, req.endDate, req.isHalfDay);

    const newApp: LeaveApplication = {
      _id: `la_${Date.now()}`,
      organizationId: CURRENT_ORG.id,
      employeeId: req.employeeId,
      employeeName: emp ? `${emp.firstName} ${emp.lastName}` : req.employeeId,
      department: emp?.departmentName || '',
      leaveTypeCode: req.leaveTypeCode,
      leaveTypeName: leaveType?.name || req.leaveTypeCode,
      startDate: req.startDate,
      endDate: req.endDate,
      isHalfDay: req.isHalfDay,
      halfDaySession: req.halfDaySession,
      totalDays: req.isHalfDay ? 0.5 : Math.max(1, workingDays),
      workingDays,
      reason: req.reason,
      supportingDocName: req.supportingDocName || (req.isHalfDay ? undefined : 'Supporting_Note.pdf'),
      status: 'pending',
      appliedAt: new Date().toISOString()
    };

    this.leaveApplications.unshift(newApp);

    // update balance pending
    const bal = this.leaveBalances.find((b) => b.employeeId === req.employeeId && b.leaveTypeCode === req.leaveTypeCode);
    if (bal) {
      bal.pending += newApp.workingDays;
      bal.available = Math.max(0, bal.available - newApp.workingDays);
    }

    this.notifications.unshift({
      _id: `notif_${Date.now()}`,
      organizationId: CURRENT_ORG.id,
      userId: 'user_admin',
      title: 'New Leave Application',
      message: `${newApp.employeeName} submitted a leave request for ${newApp.startDate}`,
      type: 'leave',
      timestamp: 'Just now',
      read: false,
      link: 'leave'
    });

    this.addAudit({
      userName: newApp.employeeName,
      userEmail: emp?.officialEmail || '',
      action: 'Leave Applied',
      module: 'Leave',
      entity: `${newApp.leaveTypeName} (${newApp.workingDays} days)`,
      newValue: `${newApp.startDate} to ${newApp.endDate} (${newApp.reason})`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return newApp;
  }

  public async decideLeave(
    id: string,
    decision: 'approved' | 'rejected' | 'sent_back',
    comment: string,
    decidedByName: string
  ): Promise<LeaveApplication> {
    const app = this.leaveApplications.find((a) => a._id === id);
    if (!app) throw new Error('Leave application not found');

    app.status = decision;
    app.managerComment = comment;
    app.approverName = decidedByName;
    app.decidedAt = new Date().toISOString();

    const bal = this.leaveBalances.find((b) => b.employeeId === app.employeeId && b.leaveTypeCode === app.leaveTypeCode);
    if (bal) {
      bal.pending = Math.max(0, bal.pending - app.workingDays);
      if (decision === 'approved') {
        bal.used += app.workingDays;
      } else {
        bal.available += app.workingDays; // restore
      }
    }

    this.notifications.unshift({
      _id: `notif_${Date.now()}`,
      organizationId: CURRENT_ORG.id,
      userId: 'user_emp',
      title: `Leave Request ${decision.toUpperCase()}`,
      message: `Your leave request for ${app.startDate} has been ${decision} by ${decidedByName}`,
      type: 'leave',
      timestamp: 'Just now',
      read: false,
      link: 'leave'
    });

    this.addAudit({
      userName: decidedByName,
      userEmail: '',
      action: `Leave ${decision.toUpperCase()}`,
      module: 'Leave',
      entity: `Application #${app._id} (${app.employeeName})`,
      newValue: `Decision: ${decision}, Note: ${comment}`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return { ...app };
  }

  // --- Shifts ---
  public async assignShift(shiftId: string, targetType: 'employee' | 'department' | 'location' | 'bulk', targetId: string) {
    const shift = this.shifts.find((s) => s._id === shiftId);
    if (!shift) throw new Error('Shift not found');

    let updatedCount = 0;
    this.employees.forEach((emp) => {
      let match = false;
      if (targetType === 'employee' && (emp.employeeId === targetId || emp._id === targetId)) match = true;
      if (targetType === 'department' && emp.departmentId === targetId) match = true;
      if (targetType === 'location' && emp.locationId === targetId) match = true;
      if (targetType === 'bulk') match = true;

      if (match) {
        emp.shiftId = shift._id;
        emp.shiftName = shift.name;
        updatedCount++;
      }
    });

    shift.assignedCount += updatedCount;

    this.addAudit({
      userName: '',
      userEmail: '',
      action: 'Shift Assigned',
      module: 'Shift',
      entity: `${shift.name} (${shift.code})`,
      newValue: `Assigned to ${targetType}: ${targetId} (${updatedCount} employees)`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return { success: true, updatedCount };
  }

  // --- Integrations ---
  public async getIntegrations(): Promise<AttendanceIntegration[]> {
    return [...this.integrations];
  }

  public async getSyncLogs(integrationId?: string): Promise<SyncRunLog[]> {
    if (integrationId) {
      return this.syncLogs.filter((l) => l.integrationId === integrationId);
    }
    return [...this.syncLogs];
  }

  public async triggerSync(integrationId: string): Promise<SyncRunLog> {
    const integ = this.integrations.find((i) => i._id === integrationId);
    if (!integ) throw new Error('Integration not found');

    const added = Math.floor(Math.random() * 20) + 10;
    integ.stats.recordsReceived += added;
    integ.stats.imported += added - 1;
    integ.stats.duplicate += 1;
    integ.lastSuccessfulSync = 'Just now';
    integ.lastAttemptedSync = new Date().toISOString();

    const newLog: SyncRunLog = {
      _id: `log_${Date.now()}`,
      integrationId,
      timestamp: new Date().toISOString(),
      status: 'success',
      totalRead: added,
      processed: added - 1,
      failed: 1,
      message: `Manual trigger sync completed. Ingested ${added - 1} fresh punch events.`,
      rawSample: `{"source": "${integ.vendor}", "records": ${added}, "timestamp": "${new Date().toISOString()}"}`
    };

    this.syncLogs.unshift(newLog);

    this.addAudit({
      userName: '',
      userEmail: '',
      action: 'Integration Sync Triggered',
      module: 'Integration',
      entity: integ.name,
      newValue: `Imported ${added - 1} records, 1 duplicate ignored`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return newLog;
  }

  public async toggleIntegrationStatus(integrationId: string): Promise<AttendanceIntegration> {
    const integ = this.integrations.find((i) => i._id === integrationId);
    if (!integ) throw new Error('Integration not found');

    integ.status = integ.status === 'connected' ? 'paused' : 'connected';

    this.addAudit({
      userName: '',
      userEmail: '',
      action: integ.status === 'connected' ? 'Integration Resumed' : 'Integration Paused',
      module: 'Integration',
      entity: integ.name,
      newValue: `Status: ${integ.status}`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return { ...integ };
  }

  public async createIntegration(integData: Omit<AttendanceIntegration, '_id'>): Promise<AttendanceIntegration> {
    const created: AttendanceIntegration = {
      ...integData,
      _id: `integ_${Date.now()}`
    };
    this.integrations.push(created);

    this.addAudit({
      userName: '',
      userEmail: '',
      action: 'New Integration Configured',
      module: 'Integration',
      entity: `${created.name} (${created.vendor})`,
      newValue: `Type: ${created.type}, Status: ${created.status}`,
      ipAddress: '',
      status: 'success'
    });

    this.saveState();
    return created;
  }

  // --- Notifications & Audit ---
  public async getNotifications(): Promise<Notification[]> {
    return [...this.notifications];
  }

  public async markNotificationRead(id: string): Promise<void> {
    const n = this.notifications.find((item) => item._id === id);
    if (n) {
      n.read = true;
      this.saveState();
    }
  }

  public async markAllNotificationsRead(): Promise<void> {
    this.notifications.forEach((n) => (n.read = true));
    this.saveState();
  }

  public async getAuditLogs(): Promise<AuditLog[]> {
    return [...this.auditLogs];
  }

  private addAudit(log: Omit<AuditLog, '_id' | 'organizationId' | 'timestamp'>) {
    const newLog: AuditLog = {
      ...log,
      _id: `aud_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      organizationId: CURRENT_ORG.id,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19)
    };
    this.auditLogs.unshift(newLog);
  }

  // --- Muster Roll Aggregation Engine ---
  public async getMusterRollData(filters?: {
    departmentId?: string;
    locationId?: string;
    shiftId?: string;
    searchQuery?: string;
  }) {
    let filteredEmployees = [...this.employees];

    if (filters?.departmentId && filters.departmentId !== 'all') {
      filteredEmployees = filteredEmployees.filter((e) => e.departmentId === filters.departmentId);
    }
    if (filters?.locationId && filters.locationId !== 'all') {
      filteredEmployees = filteredEmployees.filter((e) => e.locationId === filters.locationId);
    }
    if (filters?.shiftId && filters.shiftId !== 'all') {
      filteredEmployees = filteredEmployees.filter((e) => e.shiftId === filters.shiftId);
    }
    if (filters?.searchQuery) {
      const q = filters.searchQuery.toLowerCase();
      filteredEmployees = filteredEmployees.filter(
        (e) =>
          e.firstName.toLowerCase().includes(q) ||
          e.lastName.toLowerCase().includes(q) ||
          e.employeeId.toLowerCase().includes(q) ||
          e.departmentName.toLowerCase().includes(q)
      );
    }

    const daysCount = 30; // 30 days of September
    const days = Array.from({ length: daysCount }, (_, i) => i + 1);

    const rows = filteredEmployees.map((emp) => {
      const empRecords = this.attendanceRecords.filter((r) => r.employeeId === emp.employeeId);
      const recordMap: Record<number, AttendanceRecord> = {};
      empRecords.forEach((r) => {
        const dayNum = parseInt(r.date.split('-')[2], 10);
        recordMap[dayNum] = r;
      });

      const dayCells = days.map((dayNum) => {
        const record = recordMap[dayNum];
        const dayOfWeek = new Date(2026, 8, dayNum).getDay();
        let defaultStatus: AttendanceStatusCode = (dayOfWeek === 0 || dayOfWeek === 6) ? 'WO' : (dayNum === 14 ? 'H' : 'P');
        const statusCode = record ? record.statusCode : defaultStatus;
        return {
          day: dayNum,
          statusCode,
          record: record || {
            _id: `synth_${emp.employeeId}_${dayNum}`,
            organizationId: CURRENT_ORG.id,
            employeeId: emp.employeeId,
            employeeName: `${emp.firstName} ${emp.lastName}`,
            department: emp.departmentName,
            date: `2026-09-${dayNum.toString().padStart(2, '0')}`,
            statusCode,
            workingHours: statusCode === 'P' ? 8.5 : 0,
            breakMinutes: statusCode === 'P' ? 60 : 0,
            lateMinutes: 0,
            earlyDepartureMinutes: 0,
            overtimeMinutes: 0,
            shiftId: emp.shiftId,
            shiftName: emp.shiftName,
            source: 'system' as const,
            punches: []
          }
        };
      });

      // Compute summaries
      let present = 0;
      let absent = 0;
      let halfDay = 0;
      let weeklyOff = 0;
      let holiday = 0;
      let leave = 0;
      let wfh = 0;
      let onDuty = 0;
      let lop = 0;
      let totalWorkingHours = 0;
      let overtimeMinutes = 0;

      dayCells.forEach(({ statusCode, record }) => {
        switch (statusCode) {
          case 'P':
          case 'REG':
            present += 1;
            totalWorkingHours += record.workingHours || 8.5;
            break;
          case 'A':
            absent += 1;
            break;
          case 'HD':
            halfDay += 1;
            present += 0.5;
            totalWorkingHours += record.workingHours || 4.5;
            break;
          case 'WO':
            weeklyOff += 1;
            break;
          case 'H':
            holiday += 1;
            break;
          case 'CL':
          case 'SL':
          case 'EL':
          case 'PL':
            leave += 1;
            break;
          case 'WFH':
            wfh += 1;
            present += 1;
            totalWorkingHours += record.workingHours || 8.0;
            break;
          case 'OD':
            onDuty += 1;
            present += 1;
            totalWorkingHours += record.workingHours || 8.5;
            break;
          case 'LOP':
            lop += 1;
            absent += 1;
            break;
          case 'MP':
            present += 0.5;
            totalWorkingHours += record.workingHours || 4.0;
            break;
        }
        if (record.overtimeMinutes) overtimeMinutes += record.overtimeMinutes;
      });

      const workingDays = 21; // standard working days in Sept 2026

      return {
        employee: emp,
        dayCells,
        summary: {
          calendarDays: 30,
          workingDays,
          present: Math.round(present * 10) / 10,
          absent,
          halfDay,
          weeklyOff,
          holiday,
          leave,
          wfh,
          onDuty,
          lop,
          totalWorkingHours: Math.round(totalWorkingHours),
          overtimeHours: Math.round(overtimeMinutes / 60)
        }
      };
    });

    return {
      monthName: 'September 2026',
      totalDays: 30,
      days,
      rows
    };
  }
}

export const hrmsService = new HRMSService();
