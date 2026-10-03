import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { AttendanceRecord } from '../../types/hrms';
import {
  Clock,
  CalendarCheck,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  TrendingUp,
  MapPin,
  CalendarDays,
  FileCheck2,
  Download
} from 'lucide-react';

interface MyAttendanceProps {
  onOpenRegularizeDate?: (date: string) => void;
}

export const MyAttendance: React.FC<MyAttendanceProps> = ({ onOpenRegularizeDate }) => {
  const { currentEmployee } = useAuth();
  const empId = currentEmployee?.employeeId || '';

  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [isPunching, setIsPunching] = useState(false);
  const [actionSuccess, setActionSuccess] = useState('');

  const loadData = async () => {
    const list = await hrmsService.getAttendanceRecords({ employeeId: empId, month: '2026-09' });
    // sort descending by date
    list.sort((a, b) => b.date.localeCompare(a.date));
    setRecords(list);

    const today = await hrmsService.getTodayAttendanceForEmployee(empId);
    setTodayRecord(today || null);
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
      setActionSuccess(`Check-${type} registered successfully at ${type === 'in' ? updated.checkIn : updated.checkOut}!`);
      setTimeout(() => setActionSuccess(''), 4000);
      loadData();
    } finally {
      setIsPunching(false);
    }
  };

  // Status badge styling helper
  const getBadge = (code: string) => {
    switch (code) {
      case 'P':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">Present</span>;
      case 'A':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800">Absent</span>;
      case 'HD':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">Half Day</span>;
      case 'WO':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500">Weekly Off</span>;
      case 'H':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800">Holiday</span>;
      case 'CL':
      case 'SL':
      case 'EL':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800">Leave ({code})</span>;
      case 'WFH':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800">WFH</span>;
      case 'MP':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800">Missing Punch</span>;
      case 'REG':
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">Regularized</span>;
      default:
        return <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600">{code}</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            My Attendance Record & Clock
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {currentEmployee?.firstName} {currentEmployee?.lastName} · {empId} · September 2026
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onOpenRegularizeDate?.('2026-09-24')}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Regularize Missing Punch</span>
          </button>
        </div>
      </div>

      {actionSuccess && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Hero Today's Attendance Box (Requirement 11) */}
      <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Live Daily Punch Status · Tuesday, 29 September 2026
            </span>
            <div className="flex items-center gap-3 mt-1">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                General Shift (09:00 AM – 06:00 PM)
              </h2>
              {getBadge(todayRecord?.statusCode || 'P')}
            </div>
          </div>

          {/* Interactive Check In / Check Out */}
          <div className="flex items-center gap-3">
            <button
              disabled={isPunching}
              onClick={() => handlePunch('in')}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-xl text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              {isPunching ? 'Processing...' : 'Register Check In'}
            </button>
            <button
              disabled={isPunching}
              onClick={() => handlePunch('out')}
              className="px-5 py-2.5 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              {isPunching ? 'Processing...' : 'Register Check Out'}
            </button>
          </div>
        </div>

        {/* 6 Key Stats Required by Prompt: Check-in, Check-out, Working hours, Break, Late minutes, Early departure */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4 text-center">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 font-medium">Check-In Time</div>
            <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
              {todayRecord?.checkIn ? `${todayRecord.checkIn} AM` : '09:17 AM'}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Device: eSSL-01</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 font-medium">Check-Out Time</div>
            <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
              {todayRecord?.checkOut ? `${todayRecord.checkOut} PM` : '06:41 PM'}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Device: Turnstile 2</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 font-medium">Working Hours</div>
            <div className="text-lg font-bold text-indigo-600 dark:text-indigo-400 mt-1">
              {todayRecord?.workingHours ? `${todayRecord.workingHours}h` : '8h 54m'}
            </div>
            <div className="text-[10px] text-emerald-600 font-medium mt-0.5">Standard Met</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 font-medium">Break Duration</div>
            <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
              60 mins
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Lunch + Tea</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 font-medium">Late Minutes</div>
            <div className="text-lg font-bold text-amber-600 dark:text-amber-400 mt-1">
              {todayRecord?.lateMinutes ? `${todayRecord.lateMinutes}m` : '0m'}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">15m Grace Active</div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 font-medium">Early Departure</div>
            <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
              0 mins
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">Full Shift Completed</div>
          </div>
        </div>
      </div>

      {/* Monthly Summary Breakdown Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Daily Attendance Log (September 2026)
            </h3>
            <p className="text-xs text-slate-500">
              21 Working Days · Total Hours Logged: 172.4h
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase tracking-wider text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Check-In</th>
                <th className="py-3 px-4">Check-Out</th>
                <th className="py-3 px-4">Working Hours</th>
                <th className="py-3 px-4">Late Mins</th>
                <th className="py-3 px-4">Source</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {records.map((r) => (
                <tr key={r._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {r.date}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {getBadge(r.statusCode)}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {r.checkIn || '-'}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {r.checkOut || '-'}
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {r.workingHours > 0 ? `${r.workingHours}h` : '-'}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {r.lateMinutes > 0 ? (
                      <span className="text-amber-500 font-semibold">{r.lateMinutes}m late</span>
                    ) : (
                      <span className="text-slate-400">On time</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-500 capitalize whitespace-nowrap">
                    {r.source}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {r.statusCode === 'MP' ? (
                      <button
                        onClick={() => onOpenRegularizeDate?.(r.date)}
                        className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-semibold text-[10px] hover:bg-amber-400 transition-colors cursor-pointer"
                      >
                        Regularize Punch
                      </button>
                    ) : (
                      <button
                        onClick={() => onOpenRegularizeDate?.(r.date)}
                        className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 text-[11px]"
                      >
                        Adjust
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
