import React, { useState } from 'react';
import {
  UserCheck,
  UserX,
  Clock,
  AlertTriangle,
  AlertOctagon,
  FileCheck2,
  Home,
  Briefcase,
  TrendingUp,
  ArrowRight,
  Filter,
  Download
} from 'lucide-react';
import { DEPARTMENTS } from '../../data/mockData';

interface AttendanceDashboardProps {
  onNavigate: (tabId: string) => void;
  onOpenRegularization: () => void;
}

export const AttendanceDashboard: React.FC<AttendanceDashboardProps> = ({
  onNavigate,
  onOpenRegularization
}) => {
  const [selectedDept, setSelectedDept] = useState('all');

  const attendanceKPIs = [
    { label: 'Present Today', count: 0, sub: '86.6% turnout', color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/40', icon: UserCheck },
    { label: 'Absent Today', count: 0, sub: 'Unexcused', color: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-50 dark:bg-rose-950/40', icon: UserX },
    { label: 'Late Arrivals', count: 0, sub: '>15 mins grace', color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/40', icon: Clock },
    { label: 'Early Departures', count: 0, sub: 'Before shift end', color: 'text-orange-600 dark:text-orange-400', bg: 'bg-orange-50 dark:bg-orange-950/40', icon: AlertTriangle },
    { label: 'Missing Punches', count: 0, sub: 'Requires regularize', color: 'text-rose-500 dark:text-rose-400', bg: 'bg-rose-50 dark:bg-rose-950/40', icon: AlertOctagon },
    { label: 'Half Day', count: 0, sub: 'Logged 4.5h', color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950/40', icon: Clock },
    { label: 'Work From Home', count: 0, sub: 'Approved hybrid', color: 'text-cyan-600 dark:text-cyan-400', bg: 'bg-cyan-50 dark:bg-cyan-950/40', icon: Home },
    { label: 'On Duty (OD)', count: 0, sub: 'Client sites / travel', color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/40', icon: Briefcase },
    { label: 'Regularization Pending', count: 0, sub: 'Awaiting manager', color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950/40', icon: FileCheck2 },
  ];

  // 7-day organizational trend
  const weeklyTrend = [
    { day: 'Wed 23 Sep', present: 0, late: 0, absent: 0, wfh: 0 },
    { day: 'Thu 24 Sep', present: 0, late: 0, absent: 0, wfh: 0 },
    { day: 'Fri 25 Sep', present: 0, late: 0, absent: 0, wfh: 0 },
    { day: 'Sat 26 Sep', present: 0, late: 0, absent: 0, wfh: 0 }, // Weekend
    { day: 'Sun 27 Sep', present: 0, late: 0, absent: 0, wfh: 0 }, // Weekend
    { day: 'Mon 28 Sep', present: 0, late: 0, absent: 0, wfh: 0 },
    { day: 'Tue 29 Sep', present: 0, late: 0, absent: 0, wfh: 0 }, // Today
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Attendance Command Center
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Realtime biometric feeds, turnstile analytics and shift adherence · September 2026
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('attendance-calendar')}
            className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition-colors cursor-pointer"
          >
            Attendance Calendar
          </button>
          <button
            onClick={() => onNavigate('muster-roll')}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            Open Muster Roll
          </button>
        </div>
      </div>

      {/* 9 Status KPI Cards (Requirement 10) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {attendanceKPIs.map((kpi, idx) => {
          const Icon = kpi.icon;
          return (
            <div
              key={idx}
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-500 truncate">{kpi.label}</span>
                <div className={`p-1.5 rounded-lg ${kpi.bg} ${kpi.color}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900 dark:text-slate-100">{kpi.count}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{kpi.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Attendance Trends Chart Simulation */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                7-Day Workforce Turnout Trend
              </h2>
              <p className="text-xs text-slate-500">Present, Late Arrivals, and WFH daily distribution</p>
            </div>
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5" /> 89.2% Average
            </span>
          </div>

          {/* Bar Chart Simulation */}
          <div className="space-y-4 pt-2">
            {weeklyTrend.map((wt) => (
              <div key={wt.day} className="space-y-1 text-xs">
                <div className="flex items-center justify-between font-medium">
                  <span className="text-slate-700 dark:text-slate-300 w-28">{wt.day}</span>
                  <div className="flex items-center gap-3 text-slate-500 text-[11px]">
                    <span className="text-emerald-600 font-semibold">{wt.present} Present</span>
                    <span className="text-amber-500">{wt.late} Late</span>
                    <span className="text-cyan-500">{wt.wfh} WFH</span>
                    <span className="text-rose-500">{wt.absent} Absent</span>
                  </div>
                </div>

                <div className="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    style={{ width: `${(wt.present / 486) * 100}%` }}
                    className="h-full bg-emerald-500"
                    title={`Present: ${wt.present}`}
                  />
                  <div
                    style={{ width: `${(wt.wfh / 486) * 100}%` }}
                    className="h-full bg-cyan-400"
                    title={`WFH: ${wt.wfh}`}
                  />
                  <div
                    style={{ width: `${(wt.late / 486) * 100}%` }}
                    className="h-full bg-amber-400"
                    title={`Late: ${wt.late}`}
                  />
                  <div
                    style={{ width: `${(wt.absent / 486) * 100}%` }}
                    className="h-full bg-rose-400"
                    title={`Absent: ${wt.absent}`}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-4 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Present</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-cyan-400" /> WFH</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400" /> Late</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-400" /> Absent</span>
          </div>
        </div>

        {/* Working Hours Adherence */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Working Hours Distribution
              </h2>
              <span className="text-[11px] text-slate-400">Target: 8.5h</span>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-800">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-700 dark:text-slate-300">Standard (8.0h - 9.5h)</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">342 staff (81%)</span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-2 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: '81%' }} />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-800">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-700 dark:text-slate-300">Overtime (&gt; 9.5h)</span>
                  <span className="text-indigo-600 dark:text-indigo-400 font-bold">54 staff (13%)</span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-2 overflow-hidden">
                  <div className="h-full bg-indigo-500" style={{ width: '13%' }} />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-800">
                <div className="flex justify-between font-medium">
                  <span className="text-slate-700 dark:text-slate-300">Under-hours (&lt; 7.5h)</span>
                  <span className="text-amber-600 dark:text-amber-400 font-bold">25 staff (6%)</span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-2 overflow-hidden">
                  <div className="h-full bg-amber-500" style={{ width: '6%' }} />
                </div>
              </div>
            </div>
          </div>

          <button
            onClick={onOpenRegularization}
            className="w-full mt-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
          >
            Review Regularization Queue (5)
          </button>
        </div>
      </div>
    </div>
  );
};
