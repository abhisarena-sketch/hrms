import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { AttendanceRecord, LeaveBalance, LeaveApplication } from '../../types/hrms';
import {
  Clock,
  CalendarCheck,
  Palmtree,
  CheckCircle2,
  FileCheck2,
  CalendarDays,
  ArrowRight,
  PlusCircle,
  FileText,
  AlertCircle,
  TrendingUp,
  MapPin,
  Coffee
} from 'lucide-react';

interface EmployeeDashboardProps {
  onNavigate: (tabId: string) => void;
  onOpenApplyLeave: () => void;
  onOpenRegularize: () => void;
}

export const EmployeeDashboard: React.FC<EmployeeDashboardProps> = ({
  onNavigate,
  onOpenApplyLeave,
  onOpenRegularize
}) => {
  const { currentEmployee } = useAuth();
  const empId = currentEmployee?.employeeId || '';
  const firstName = currentEmployee?.firstName || 'there';

  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [pendingRequests, setPendingRequests] = useState<LeaveApplication[]>([]);
  const [isPunching, setIsPunching] = useState(false);
  const [message, setMessage] = useState('');

  const loadData = async () => {
    const today = await hrmsService.getTodayAttendanceForEmployee(empId);
    setTodayRecord(today || null);

    const b = await hrmsService.getLeaveBalances(empId);
    setBalances(b);

    const leaves = await hrmsService.getLeaveApplications();
    setPendingRequests(leaves.filter((l) => l.employeeId === empId));
  };

  useEffect(() => {
    loadData();
    const unsub = hrmsService.subscribe(() => {
      loadData();
    });
    return unsub;
  }, [empId]);

  const handlePunch = async (type: 'in' | 'out') => {
    setIsPunching(true);
    try {
      const updated = await hrmsService.performPunch(empId, type);
      setTodayRecord(updated);
      setMessage(`Successfully registered check-${type} at ${type === 'in' ? updated.checkIn : updated.checkOut}!`);
      setTimeout(() => setMessage(''), 4000);
    } finally {
      setIsPunching(false);
    }
  };

  const holidays = hrmsService.getHolidays().slice(4, 8); // upcoming holidays in Q3/Q4

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Good Morning, {firstName} 👋
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {[currentEmployee?.designationTitle, currentEmployee?.departmentName, currentEmployee?.locationName].filter(Boolean).join(' · ')} · Tuesday, 29 September 2026
          </p>
        </div>

        {/* Quick Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onOpenApplyLeave}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Apply Leave</span>
          </button>
          <button
            onClick={onOpenRegularize}
            className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5 text-amber-500" />
            <span>Regularize Attendance</span>
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {/* Hero Attendance Punch & Realtime Status Widget */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-6 rounded-2xl bg-gradient-to-br from-white to-slate-50 dark:from-slate-900 dark:to-slate-850 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Today's Attendance Punch Clock
                </span>
              </div>
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                Shift: General (09:00 - 18:00)
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 my-6 text-center">
              <div className="p-3 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500">First In</div>
                <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                  {todayRecord?.checkIn || '--:--'}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Biometric Turnstile</div>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500">Last Out</div>
                <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                  {todayRecord?.checkOut || '--:--'}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Exit Scanner</div>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500">Effective Hours</div>
                <div className="text-xl font-bold text-indigo-600 dark:text-indigo-400 mt-1">
                  {todayRecord?.workingHours ? `${todayRecord.workingHours}h` : '0h'}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Target: 8.0h</div>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500">Status</div>
                <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                  {todayRecord?.statusCode === 'P' ? 'Present' : (todayRecord?.statusCode || 'Present')}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">Within Grace Period</div>
              </div>
            </div>
          </div>

          {/* Interactive Check In / Check Out Buttons */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              <span>Biometric Verified</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                disabled={isPunching}
                onClick={() => handlePunch('in')}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-lg text-xs font-semibold transition-all cursor-pointer shadow-xs disabled:opacity-50"
              >
                {isPunching ? 'Registering...' : 'Web Check In'}
              </button>
              <button
                disabled={isPunching}
                onClick={() => handlePunch('out')}
                className="px-4 py-2 bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold transition-all cursor-pointer shadow-xs disabled:opacity-50"
              >
                {isPunching ? 'Registering...' : 'Web Check Out'}
              </button>
            </div>
          </div>
        </div>

        {/* Quick Leave Balance Cards */}
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Palmtree className="w-4 h-4 text-emerald-500" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  My Leave Balances
                </h2>
              </div>
              <button
                onClick={() => onNavigate('leave-dashboard')}
                className="text-xs text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
              >
                History
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 my-3 text-xs">
              {balances.slice(0, 4).map((b) => (
                <div
                  key={b.leaveTypeCode}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800"
                >
                  <div className="text-slate-500 text-[11px] truncate">{b.leaveTypeName}</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {b.available} <span className="text-[11px] font-normal text-slate-400">days</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1 flex justify-between">
                    <span>Used: {b.used}</span>
                    {b.pending > 0 && <span className="text-amber-500 font-medium">Pending: {b.pending}</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Payslip future functionality note / Quick Links */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <button
              onClick={() => onNavigate('my-attendance')}
              className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
            >
              Detailed Punch Log <ArrowRight className="w-3 h-3" />
            </button>
            <span
              title="Payroll module"
              className="text-[11px] text-slate-400 cursor-not-allowed opacity-60 flex items-center gap-1"
            >
              <FileText className="w-3 h-3" /> Payslips (External)
            </span>
          </div>
        </div>
      </div>

      {/* Middle Row: Pending Requests + Upcoming Holidays */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pending Requests & Regularizations */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                My Pending Approvals
              </h2>
            </div>
            <button
              onClick={() => onNavigate('regularization')}
              className="text-xs text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
            >
              View Requests
            </button>
          </div>

          <div className="space-y-3 text-xs">
            {pendingRequests.map((req) => (
              <div
                key={req._id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40"
              >
                <div className="flex items-center justify-between font-medium">
                  <span className="text-slate-900 dark:text-slate-100">
                    {req.leaveTypeName} · {req.startDate} {req.endDate !== req.startDate ? `to ${req.endDate}` : ''}
                  </span>
                  <span className={`text-[11px] font-semibold capitalize ${
                    req.status === 'approved' ? 'text-emerald-500' : 'text-amber-500'
                  }`}>
                    {req.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Reason: {req.reason} ({req.workingDays} working days)
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Upcoming Org Holidays */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <CalendarCheck className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Upcoming Public Holidays
              </h2>
            </div>
            <button
              onClick={() => onNavigate('holidays')}
              className="text-xs text-indigo-600 dark:text-indigo-400 font-medium hover:underline"
            >
              Full Roster
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {holidays.map((h) => (
              <div key={h._id} className="py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">{h.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {h.dayOfWeek} · {h.locations.join(', ')}
                  </div>
                </div>
                <div className="text-right">
                  <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                    {h.date}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
