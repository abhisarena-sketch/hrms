import React, { useState, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { LeaveTypeCode, LeaveBalance } from '../../types/hrms';
import { LEAVE_TYPES } from '../../data/mockData';
import {
  X,
  Palmtree,
  Calendar,
  AlertCircle,
  CheckCircle2,
  FileText,
  UploadCloud,
  Info
} from 'lucide-react';

interface ApplyLeaveModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const ApplyLeaveModal: React.FC<ApplyLeaveModalProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const { currentEmployee } = useAuth();
  const empId = currentEmployee?.employeeId || '';

  const [leaveTypeCode, setLeaveTypeCode] = useState<LeaveTypeCode>('CL');
  const [startDate, setStartDate] = useState('2026-10-05');
  const [endDate, setEndDate] = useState('2026-10-06');
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [halfDaySession, setHalfDaySession] = useState<'first_half' | 'second_half'>('second_half');
  const [reason, setReason] = useState('Family celebration and festive travel.');
  const [docName, setDocName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Calculate working days & exclusion statistics
  const calculation = useMemo(() => {
    if (!startDate || !endDate) {
      return { totalDays: 0, workingDays: 0, holidaysExcluded: 0, weeklyOffsExcluded: 0 };
    }

    if (isHalfDay) {
      return { totalDays: 0.5, workingDays: 0.5, holidaysExcluded: 0, weeklyOffsExcluded: 0 };
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (start > end) {
      return { totalDays: 0, workingDays: 0, holidaysExcluded: 0, weeklyOffsExcluded: 0 };
    }

    let working = 0;
    let holidaysCount = 0;
    let weekendCount = 0;
    let totalCalendar = 0;

    const cur = new Date(start);
    const orgHolidays = hrmsService.getHolidays();

    while (cur <= end) {
      totalCalendar++;
      const dayOfWeek = cur.getDay(); // 0 is Sun, 6 is Sat
      const dateStr = cur.toISOString().split('T')[0];
      const isHol = orgHolidays.some((h) => h.date === dateStr);

      if (dayOfWeek === 0 || dayOfWeek === 6) {
        weekendCount++;
      } else if (isHol) {
        holidaysCount++;
      } else {
        working++;
      }
      cur.setDate(cur.getDate() + 1);
    }

    return {
      totalDays: totalCalendar,
      workingDays: working,
      holidaysExcluded: holidaysCount,
      weeklyOffsExcluded: weekendCount
    };
  }, [startDate, endDate, isHalfDay]);

  // Current balance check
  const [currentBalance, setCurrentBalance] = useState<number>(6.5);

  React.useEffect(() => {
    hrmsService.getLeaveBalances(empId).then((bals) => {
      const match = bals.find((b) => b.leaveTypeCode === leaveTypeCode);
      setCurrentBalance(match?.available ?? 6.5);
    });
  }, [empId, leaveTypeCode]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (calculation.workingDays <= 0) {
      setError('Please select valid dates that include at least one working day.');
      return;
    }

    if (leaveTypeCode !== 'LOP' && calculation.workingDays > currentBalance) {
      setError(`Insufficient leave balance. You requested ${calculation.workingDays} working days, but have only ${currentBalance} available.`);
      return;
    }

    if (!reason.trim()) {
      setError('A concise reason is required for administrative tracking.');
      return;
    }

    setLoading(true);
    try {
      await hrmsService.applyLeave({
        employeeId: empId,
        leaveTypeCode,
        startDate,
        endDate: isHalfDay ? startDate : endDate,
        isHalfDay,
        halfDaySession: isHalfDay ? halfDaySession : undefined,
        reason,
        supportingDocName: docName || undefined
      });
      onSuccess?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit application');
    } finally {
      setLoading(false);
    }
  };

  const remainingAfter = Math.max(0, currentBalance - calculation.workingDays);

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900/60">
          <div className="flex items-center gap-2">
            <Palmtree className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Apply Leave Application
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 rounded-lg flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Leave Type Selector (Requirement 14: 10 Indian Leave Types) */}
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Leave Category
            </label>
            <select
              value={leaveTypeCode}
              onChange={(e) => setLeaveTypeCode(e.target.value as LeaveTypeCode)}
              className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 font-medium"
            >
              {LEAVE_TYPES.map((lt) => (
                <option key={lt.code} value={lt.code}>
                  {lt.name} ({lt.code}) — {lt.description}
                </option>
              ))}
            </select>
          </div>

          {/* Half Day Checkbox */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
            <div>
              <span className="font-medium text-slate-800 dark:text-slate-200">Half Day Application</span>
              <p className="text-[11px] text-slate-500">Only 0.5 working day will be deducted</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={isHalfDay}
                onChange={(e) => setIsHalfDay(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-hidden rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600" />
            </label>
          </div>

          {/* Half Day Session selector */}
          {isHalfDay ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setEndDate(e.target.value);
                  }}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Session</label>
                <select
                  value={halfDaySession}
                  onChange={(e) => setHalfDaySession(e.target.value as any)}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="first_half">First Half (Morning)</option>
                  <option value="second_half">Second Half (Afternoon)</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  required
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  required
                />
              </div>
            </div>
          )}

          {/* Dynamic Working Days & Exclusion Calculations (Requirement 15) */}
          <div className="p-3.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900/60">
            <span className="font-semibold text-indigo-900 dark:text-indigo-300 text-[11px] uppercase tracking-wider block mb-2">
              Automatic Working Days Breakdown
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
              <div className="p-2 rounded-lg bg-white dark:bg-slate-850 border border-indigo-100 dark:border-indigo-900/40">
                <span className="text-slate-400 text-[10px]">Total Days</span>
                <div className="font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">
                  {calculation.totalDays}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-850 border border-indigo-100 dark:border-indigo-900/40">
                <span className="text-slate-400 text-[10px]">Weekly Offs Excl</span>
                <div className="font-semibold text-slate-500 text-sm mt-0.5">
                  {calculation.weeklyOffsExcluded}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-850 border border-indigo-100 dark:border-indigo-900/40">
                <span className="text-slate-400 text-[10px]">Holidays Excl</span>
                <div className="font-semibold text-slate-500 text-sm mt-0.5">
                  {calculation.holidaysExcluded}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-white dark:bg-slate-850 border border-indigo-200 dark:border-indigo-800">
                <span className="text-indigo-600 dark:text-indigo-400 text-[10px] font-bold">Payable Days</span>
                <div className="font-bold text-indigo-600 dark:text-indigo-400 text-sm mt-0.5">
                  {calculation.workingDays}
                </div>
              </div>
            </div>

            <div className="mt-3 pt-2 border-t border-indigo-100 dark:border-indigo-900/50 flex justify-between text-slate-600 dark:text-slate-300 text-[11px]">
              <span>Available Quota: <strong>{currentBalance} days</strong></span>
              <span>Balance After: <strong className={remainingAfter < 0 ? 'text-rose-500' : 'text-emerald-500'}>{remainingAfter} days</strong></span>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Reason / Remark *
            </label>
            <textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="State the reason for absence..."
              className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500"
              required
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || (leaveTypeCode !== 'LOP' && calculation.workingDays > currentBalance)}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Submitting...' : 'Submit Leave Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
