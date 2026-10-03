import React from 'react';
import {
  Users,
  UserCheck,
  UserX,
  Palmtree,
  Home,
  Clock,
  AlertOctagon,
  FileCheck2,
  TrendingUp,
  ArrowUpRight,
  ArrowRight,
  Building,
  CheckCircle2,
  XCircle,
  Activity,
  Layers
} from 'lucide-react';
import { CURRENT_ORG, DEPARTMENTS } from '../../data/mockData';

interface AdminDashboardProps {
  onNavigate: (tabId: string) => void;
  onOpenRegularization: () => void;
  onOpenLeaveApprovals: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  onNavigate,
  onOpenRegularization,
  onOpenLeaveApprovals
}) => {
  // Enterprise realistic KPI figures
  const kpis = [
    { label: 'Total Headcount', value: '0', sub: '—', icon: Users, color: 'text-indigo-600 dark:text-indigo-400', bg: 'bg-indigo-50 dark:bg-indigo-950/40', link: 'employees' },
    { label: 'Present Today', value: '0', sub: '—', icon: UserCheck, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/40', link: 'attendance-dashboard' },
    { label: 'Absent Today', value: '0', sub: '—', icon: UserX, color: 'text-rose-600 dark:text-rose-400', bg: 'bg-rose-50 dark:bg-rose-950/40', link: 'attendance-exceptions' },
    { label: 'On Approved Leave', value: '0', sub: '—', icon: Palmtree, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/40', link: 'leave-dashboard' },
    { label: 'Work From Home', value: '0', sub: '—', icon: Home, color: 'text-cyan-600 dark:text-cyan-400', bg: 'bg-cyan-50 dark:bg-cyan-950/40', link: 'attendance-dashboard' },
    { label: 'Late Arrivals', value: '0', sub: '—', icon: Clock, color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/40', link: 'attendance-exceptions' },
    { label: 'Missing Punches', value: '0', sub: '—', icon: AlertOctagon, color: 'text-orange-600 dark:text-orange-400', bg: 'bg-orange-50 dark:bg-orange-950/40', link: 'attendance-exceptions' },
    { label: 'Pending Approvals', value: '0', sub: '—', icon: FileCheck2, color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950/40', link: 'leave-approvals' },
  ];

  // Department attendance breakdown
  const deptStats = [] as any[];

  // Recent attendance exceptions requiring attention
  const recentExceptions = [] as any[];

  // Recent activities / movements
  const recentActivities = [] as any[];

  return (
    <div className="space-y-6">
      {/* Top Banner / Welcome Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Executive HRMS Console</span>
            <span aria-hidden="true">·</span>
            <span>{CURRENT_ORG.name}</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">All 6 Centres Online</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            Enterprise Workforce Overview
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('muster-roll')}
            className="px-3 py-1.5 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <span>View Muster Roll</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onNavigate('integrations')}
            className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5 text-indigo-500" />
            <span>Biometric Sync</span>
          </button>
        </div>
      </div>

      {/* 8 Metric KPI Cards (Requirement 7) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-3 sm:gap-4">
        {kpis.map((kpi, idx) => {
          const Icon = kpi.icon;
          return (
            <div
              key={idx}
              onClick={() => onNavigate(kpi.link)}
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400/60 dark:hover:border-indigo-500/60 transition-all cursor-pointer shadow-xs hover:shadow-md group"
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                  {kpi.label}
                </span>
                <div className={`p-2 rounded-lg ${kpi.bg} ${kpi.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                {kpi.value}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between">
                <span>{kpi.sub}</span>
                <ArrowRight className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Charts & Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Attendance Distribution / Department Breakdown (2 cols) */}
        <div className="lg:col-span-2 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Department-wise Attendance Health
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Daily recorded turnout against active department rosters
              </p>
            </div>
            <button
              onClick={() => onNavigate('attendance-dashboard')}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 font-medium"
            >
              Full Details <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-3.5">
            {deptStats.map((d) => (
              <div key={d.name} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 w-32 truncate">{d.name}</span>
                    <span className="text-[11px] text-slate-400 hidden sm:inline">
                      {d.present} / {d.total} present
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-500 text-[11px]">
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{d.rate}%</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-blue-500">{d.leave} Leave</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-rose-500">{d.absent} Absent</span>
                  </div>
                </div>

                {/* Turnout Progress Bar */}
                <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    style={{ width: `${(d.present / d.total) * 100}%` }}
                    className="h-full bg-emerald-500 transition-all duration-500"
                    title={`Present: ${d.present}`}
                  />
                  <div
                    style={{ width: `${(d.leave / d.total) * 100}%` }}
                    className="h-full bg-blue-400 transition-all duration-500"
                    title={`Leave: ${d.leave}`}
                  />
                  <div
                    style={{ width: `${(d.absent / d.total) * 100}%` }}
                    className="h-full bg-rose-400 transition-all duration-500"
                    title={`Absent: ${d.absent}`}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Legend */}
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-4 text-[11px] text-slate-500">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
              <span>Present</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-400 inline-block" />
              <span>Approved Leave</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-400 inline-block" />
              <span>Absent</span>
            </div>
          </div>
        </div>

        {/* Leave Utilization & Shift Allocation (1 col) */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Monthly Leave Distribution
              </h2>
              <span className="text-[11px] text-slate-400 font-medium">Sep 2026</span>
            </div>

            <div className="space-y-3">
              {[
                { type: 'Casual Leave (CL)', count: 0, percentage: 0, color: 'bg-indigo-500' },
                { type: 'Sick Leave (SL)', count: 0, percentage: 0, color: 'bg-emerald-500' },
                { type: 'Earned Leave (EL)', count: 0, percentage: 0, color: 'bg-blue-500' },
                { type: 'Compensatory Off', count: 0, percentage: 0, color: 'bg-amber-500' },
                { type: 'Loss of Pay (LOP)', count: 0, percentage: 0, color: 'bg-rose-500' },
              ].map((item) => (
                <div key={item.type} className="text-xs space-y-1">
                  <div className="flex justify-between font-medium">
                    <span className="text-slate-700 dark:text-slate-300">{item.type}</span>
                    <span className="text-slate-500">{item.count} days ({item.percentage}%)</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div className={`h-full ${item.color}`} style={{ width: `${item.percentage}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Shift Allocation Breakdown
              </h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-500 text-[11px]">General (09:00-18:00)</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">382 staff</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-500 text-[11px]">Morning (06:00-15:00)</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">46 staff</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-500 text-[11px]">Evening (14:00-23:00)</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">38 staff</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <div className="text-slate-500 text-[11px]">Night (22:00-06:00)</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5">20 staff</div>
                </div>
              </div>
            </div>
          </div>

          <button
            onClick={() => onNavigate('shifts')}
            className="w-full mt-4 py-2 text-xs text-center font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 rounded-lg transition-colors"
          >
            Manage Shifts & Rosters
          </button>
        </div>
      </div>

      {/* Bottom Grid: Exceptions + Pending Approvals + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Attendance Exceptions Requiring Action */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Attendance Exceptions
              </h2>
            </div>
            <button
              onClick={() => onNavigate('attendance-exceptions')}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
            >
              View All (8)
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {recentExceptions.map((ex, i) => (
              <div key={i} className="py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {ex.name} <span className="text-[11px] text-slate-400">({ex.empId})</span>
                  </div>
                  <div className="text-[11px] text-rose-500 dark:text-rose-400 font-medium">
                    {ex.issue} · {ex.date}
                  </div>
                </div>
                <button
                  onClick={onOpenRegularization}
                  className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:text-indigo-600 dark:hover:text-indigo-400 text-slate-700 dark:text-slate-300 rounded border border-slate-200 dark:border-slate-700 transition-colors"
                >
                  Review
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Pending Approvals Quick Drawer */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-purple-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pending Approvals
              </h2>
            </div>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400">
              17 Requests
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
              <div className="flex items-center justify-between font-medium">
                <span className="text-slate-900 dark:text-slate-100">Leave Applications</span>
                <span className="text-purple-600 dark:text-purple-400 font-semibold">12 Pending</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Upcoming festive leaves requiring line manager & HR sign-off.
              </p>
              <button
                onClick={onOpenLeaveApprovals}
                className="mt-2 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
              >
                Approve Leave Queue <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
              <div className="flex items-center justify-between font-medium">
                <span className="text-slate-900 dark:text-slate-100">Attendance Regularizations</span>
                <span className="text-amber-600 dark:text-amber-400 font-semibold">5 Pending</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Offsite punches, missing turnstile scans and transit adjustments.
              </p>
              <button
                onClick={onOpenRegularization}
                className="mt-2 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
              >
                Approve Regularizations <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Recent Audit / Operational Activity */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Live Operations Stream
              </h2>
            </div>
            <button
              onClick={() => onNavigate('audit-logs')}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
            >
              Audit Trail
            </button>
          </div>

          <div className="space-y-3">
            {recentActivities.map((act, idx) => (
              <div key={idx} className="flex items-start gap-2.5 text-xs">
                <div className="w-1.5 h-1.5 rounded-full bg-indigo-500 mt-1.5 shrink-0" />
                <div>
                  <p className="text-slate-700 dark:text-slate-300 leading-snug">
                    {act.text}
                  </p>
                  <span className="text-[10px] text-slate-400">{act.time}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
