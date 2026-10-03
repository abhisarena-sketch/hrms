import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { LeaveBalance, LeaveApplication } from '../../types/hrms';
import { LEAVE_TYPES } from '../../data/mockData';
import {
  Palmtree,
  PlusCircle,
  Clock,
  CheckCircle2,
  XCircle,
  FileText,
  Calendar,
  Info,
  ArrowRight
} from 'lucide-react';

interface LeaveDashboardProps {
  onOpenApplyModal: () => void;
  onOpenApprovals: () => void;
}

export const LeaveDashboard: React.FC<LeaveDashboardProps> = ({
  onOpenApplyModal,
  onOpenApprovals
}) => {
  const { currentEmployee, activeRole } = useAuth();
  const empId = currentEmployee?.employeeId || '';

  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [activeTab, setActiveTab] = useState<'balance' | 'history' | 'policies'>('balance');

  const loadData = async () => {
    const b = await hrmsService.getLeaveBalances(empId);
    setBalances(b);

    const apps = await hrmsService.getLeaveApplications();
    setApplications(apps.filter((a) => a.employeeId === empId));
  };

  useEffect(() => {
    loadData();
    const unsub = hrmsService.subscribe(() => {
      loadData();
    });
    return unsub;
  }, [empId]);

  const canApprove = activeRole === 'super_admin' || activeRole === 'hr_admin' || activeRole === 'manager';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Leave & Time-Off Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Annual entitlements, statutory leaves, balance ledgers and approval queues
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canApprove && (
            <button
              onClick={onOpenApprovals}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            >
              Pending Approvals Queue
            </button>
          )}
          <button
            onClick={onOpenApplyModal}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Apply Leave</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex gap-4 text-xs font-medium">
        <button
          onClick={() => setActiveTab('balance')}
          className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
            activeTab === 'balance'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          My Leave Balances (Quota)
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
            activeTab === 'history'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Leave Applications History ({applications.length})
        </button>
        <button
          onClick={() => setActiveTab('policies')}
          className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
            activeTab === 'policies'
              ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Company Leave Policies
        </button>
      </div>

      {/* Tab 1: Balance Grid */}
      {activeTab === 'balance' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {balances.map((b) => (
            <div
              key={b.leaveTypeCode}
              className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                    {b.leaveTypeName}
                  </h3>
                  <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {b.leaveTypeCode}
                  </span>
                </div>

                <div className="my-4">
                  <div className="text-3xl font-extrabold text-indigo-600 dark:text-indigo-400 tracking-tight">
                    {b.available}{' '}
                    <span className="text-xs font-normal text-slate-400">days available</span>
                  </div>
                </div>

                {/* 5 Balance Metrics: Available, Used, Pending, Accrued, Carry Forward (Requirement 14) */}
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <span>Used This Year:</span>{' '}
                    <strong className="text-slate-800 dark:text-slate-200">{b.used}</strong>
                  </div>
                  <div>
                    <span>Pending Approval:</span>{' '}
                    <strong className={b.pending > 0 ? 'text-amber-500' : 'text-slate-800 dark:text-slate-200'}>
                      {b.pending}
                    </strong>
                  </div>
                  <div>
                    <span>Annual Quota:</span>{' '}
                    <strong className="text-slate-800 dark:text-slate-200">{b.accrued}</strong>
                  </div>
                  <div>
                    <span>Carried Forward:</span>{' '}
                    <strong className="text-slate-800 dark:text-slate-200">{b.carryForward}</strong>
                  </div>
                </div>
              </div>

              <button
                onClick={onOpenApplyModal}
                className="w-full mt-4 py-2 bg-slate-50 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-medium rounded-lg text-xs transition-colors cursor-pointer"
              >
                Apply for {b.leaveTypeCode} →
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Applications History */}
      {activeTab === 'history' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase tracking-wider text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">Leave Type</th>
                  <th className="py-3 px-4">Duration Dates</th>
                  <th className="py-3 px-4">Working Days</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Applied At</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Approver Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {applications.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      No leave applications submitted yet.
                    </td>
                  </tr>
                ) : (
                  applications.map((app) => (
                    <tr key={app._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {app.leaveTypeName} ({app.leaveTypeCode})
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {app.startDate} {app.endDate !== app.startDate ? `to ${app.endDate}` : ''}
                        {app.isHalfDay && ' (Half Day)'}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {app.workingDays} days
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                        {app.reason}
                      </td>
                      <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                        {app.appliedAt.split('T')[0]}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          app.status === 'approved'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200'
                            : app.status === 'rejected'
                            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200'
                            : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200'
                        }`}>
                          {app.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                        {app.managerComment || (app.status === 'pending' ? 'Awaiting Manager Review' : '-')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Company Leave Policies */}
      {activeTab === 'policies' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900 text-xs">
            <h3 className="font-bold text-indigo-950 dark:text-indigo-200 text-sm mb-1">
              Leave & Attendance Policy 2026
            </h3>
            <p className="text-slate-600 dark:text-slate-300">
              The annual leave year runs from 1 January to 31 December. Casual leave cannot be carried forward. Earned leave can be accumulated up to 45 days. Medical certificates are statutory for sick leaves exceeding 2 consecutive days.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {LEAVE_TYPES.map((lt) => (
              <div
                key={lt.code}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs"
              >
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100">{lt.name}</h4>
                  <span className="font-semibold text-indigo-600 dark:text-indigo-400">{lt.totalPerYear} Days/Year</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{lt.description}</p>
                <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-between text-[11px] text-slate-400">
                  <span>Carry forward: {lt.carryForwardAllowed ? 'Permitted' : 'Lapses on 31 Dec'}</span>
                  <span>Document proof: After {lt.requiresDocumentAfterDays} days</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
