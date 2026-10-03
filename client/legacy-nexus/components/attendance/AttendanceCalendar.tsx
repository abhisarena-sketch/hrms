import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { AttendanceRecord, AttendanceStatusCode } from '../../types/hrms';
import { ChevronLeft, ChevronRight, Info, CheckCircle2, Clock } from 'lucide-react';

interface AttendanceCalendarProps {
  employeeId?: string;
  onSelectDate?: (date: string) => void;
}

export const AttendanceCalendar: React.FC<AttendanceCalendarProps> = ({
  employeeId,
  onSelectDate
}) => {
  const { currentEmployee } = useAuth();
  const targetEmpId = employeeId || currentEmployee?.employeeId || '';

  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<AttendanceRecord | null>(null);

  useEffect(() => {
    hrmsService.getAttendanceRecords({ employeeId: targetEmpId, month: '2026-09' }).then(setRecords);
    const unsub = hrmsService.subscribe(() => {
      hrmsService.getAttendanceRecords({ employeeId: targetEmpId, month: '2026-09' }).then(setRecords);
    });
    return unsub;
  }, [targetEmpId]);

  // Color mapping matching enterprise HRMS
  const getStatusColor = (code: AttendanceStatusCode) => {
    switch (code) {
      case 'P':
        return 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
      case 'A':
        return 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800';
      case 'HD':
        return 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800';
      case 'WO':
        return 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 border-slate-200 dark:border-slate-700';
      case 'H':
        return 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 border-purple-300 dark:border-purple-800';
      case 'CL':
      case 'SL':
      case 'EL':
      case 'PL':
        return 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border-blue-300 dark:border-blue-800';
      case 'LOP':
        return 'bg-red-200 dark:bg-red-950 text-red-900 dark:text-red-200 border-red-400';
      case 'WFH':
        return 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 border-cyan-300 dark:border-cyan-800';
      case 'OD':
        return 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800';
      case 'REG':
        return 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 border-emerald-400 font-bold';
      case 'MP':
        return 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300 border-orange-400 font-bold animate-pulse';
      default:
        return 'bg-slate-100 dark:bg-slate-800 text-slate-700 border-slate-300';
    }
  };

  const getStatusTitle = (code: AttendanceStatusCode) => {
    const titles: Record<AttendanceStatusCode, string> = {
      P: 'Present',
      A: 'Absent',
      HD: 'Half Day',
      WO: 'Weekly Off',
      H: 'Holiday',
      CL: 'Casual Leave',
      SL: 'Sick Leave',
      EL: 'Earned Leave',
      PL: 'Privilege Leave',
      LOP: 'Loss of Pay',
      WFH: 'Work From Home',
      OD: 'On Duty',
      REG: 'Regularized',
      MP: 'Missing Punch'
    };
    return titles[code] || code;
  };

  // Build calendar matrix for September 2026
  // Sept 1, 2026 is a Tuesday (Day 2 of week: Sun=0, Mon=1, Tue=2)
  const daysInMonth = 30;
  const startDayOffset = 2; // Tuesday start
  const calendarCells = [];

  for (let i = 0; i < startDayOffset; i++) {
    calendarCells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `2026-09-${day.toString().padStart(2, '0')}`;
    const rec = records.find((r) => r.date === dateStr);
    const dayOfWeek = new Date(2026, 8, day).getDay();
    let defaultCode: AttendanceStatusCode = (dayOfWeek === 0 || dayOfWeek === 6) ? 'WO' : (day === 14 ? 'H' : 'P');

    calendarCells.push({
      day,
      dateStr,
      statusCode: rec ? rec.statusCode : defaultCode,
      record: rec
    });
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Attendance Calendar Grid
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Color-coded shift turnout & leave roster · September 2026
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-1 text-xs">
            <button className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 font-semibold text-slate-800 dark:text-slate-200">
              September 2026
            </span>
            <button className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Enterprise Status Legend (Requirement 10) */}
      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">
          Status Legend:
        </span>
        {[
          { code: 'P', label: 'Present' },
          { code: 'A', label: 'Absent' },
          { code: 'HD', label: 'Half Day' },
          { code: 'WO', label: 'Weekly Off' },
          { code: 'H', label: 'Holiday' },
          { code: 'CL', label: 'Casual Leave' },
          { code: 'SL', label: 'Sick Leave' },
          { code: 'EL', label: 'Earned Leave' },
          { code: 'WFH', label: 'Work From Home' },
          { code: 'OD', label: 'On Duty' },
          { code: 'REG', label: 'Regularized' },
          { code: 'MP', label: 'Missing Punch' },
        ].map((item) => (
          <div key={item.code} className="flex items-center gap-1.5">
            <span
              className={`w-6 h-5 rounded text-[11px] font-bold flex items-center justify-center border ${getStatusColor(
                item.code as AttendanceStatusCode
              )}`}
            >
              {item.code}
            </span>
            <span className="text-slate-600 dark:text-slate-400 text-[11px]">{item.label}</span>
          </div>
        ))}
      </div>

      {/* Main Calendar Matrix */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="grid grid-cols-7 gap-2 mb-2 text-center text-xs font-semibold text-slate-400 uppercase tracking-wider">
          <div>Sun</div>
          <div>Mon</div>
          <div>Tue</div>
          <div>Wed</div>
          <div>Thu</div>
          <div>Fri</div>
          <div>Sat</div>
        </div>

        <div className="grid grid-cols-7 gap-2">
          {calendarCells.map((cell, idx) => {
            if (!cell) {
              return (
                <div
                  key={`empty_${idx}`}
                  className="h-24 rounded-xl bg-slate-50/50 dark:bg-slate-950/20 border border-dashed border-slate-200/50 dark:border-slate-800/50"
                />
              );
            }

            const isToday = cell.day === 29;

            return (
              <div
                key={cell.dateStr}
                onClick={() => {
                  setSelectedRecord(cell.record || null);
                  onSelectDate?.(cell.dateStr);
                }}
                className={`h-24 p-2 rounded-xl border transition-all cursor-pointer flex flex-col justify-between hover:shadow-md ${
                  isToday
                    ? 'ring-2 ring-indigo-500 bg-indigo-50/20 dark:bg-indigo-950/20 border-indigo-300 dark:border-indigo-700'
                    : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-indigo-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-bold ${isToday ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-700 dark:text-slate-300'}`}>
                    {cell.day}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${getStatusColor(
                      cell.statusCode
                    )}`}
                  >
                    {cell.statusCode}
                  </span>
                </div>

                <div className="text-[10px] text-slate-500">
                  {cell.record?.checkIn ? (
                    <div>
                      <div>In: {cell.record.checkIn}</div>
                      <div>Out: {cell.record.checkOut || '—'}</div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">{cell.record.workingHours}h</div>
                    </div>
                  ) : (
                    <div className="text-slate-400 italic">
                      {getStatusTitle(cell.statusCode)}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Day Details Modal / Card */}
      {selectedRecord && (
        <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div>
            <span className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
              Attendance Inspector: {selectedRecord.date}
            </span>
            <div className="text-slate-600 dark:text-slate-300 mt-1 flex flex-wrap gap-4">
              <span>Status: <strong>{getStatusTitle(selectedRecord.statusCode)} ({selectedRecord.statusCode})</strong></span>
              <span>Punch In: <strong>{selectedRecord.checkIn || 'None'}</strong></span>
              <span>Punch Out: <strong>{selectedRecord.checkOut || 'None'}</strong></span>
              <span>Working Hours: <strong>{selectedRecord.workingHours}h</strong></span>
              <span>Source: <strong>{selectedRecord.source}</strong></span>
            </div>
          </div>
          <button
            onClick={() => setSelectedRecord(null)}
            className="px-3 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-lg font-medium self-end sm:self-auto cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
};
