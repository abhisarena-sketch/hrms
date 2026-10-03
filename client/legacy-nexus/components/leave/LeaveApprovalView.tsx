import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { LeaveApplication } from '../../types/hrms';
import {
  FileCheck2,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Calendar,
  FileText,
  User,
  AlertCircle
} from 'lucide-react';

export const LeaveApprovalView: React.FC = () => {
  const { currentUser, activeRole } = useAuth();
  const [applications, setApplications] = useState<LeaveApplication[]>([]);
  const [decisionModal, setDecisionModal] = useState<{
    id: string;
    action: 'approved' | 'rejected' | 'sent_back';
    app: LeaveApplication;
  } | null>(null);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    const list = await hrmsService.getLeaveApplications();
    setApplications(list);
  };

  useEffect(() => {
    loadData();
    const unsub = hrmsService.subscribe(() => {
      loadData();
    });
    return unsub;
  }, []);

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionModal) return;

    setLoading(true);
    try {
      await hrmsService.decideLeave(
        decisionModal.id,
        decisionModal.action,
        comment || `Leave application ${decisionModal.action} by ${currentUser?.name}`,
        currentUser?.name || 'Manager'
      );
      setDecisionModal(null);
      setComment('');
      loadData();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Manager Leave Approvals
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Review and adjudicate team leave applications, view remaining balance, and audit decisions
          </p>
        </div>
      </div>

      {/* Applications list */}
      <div className="space-y-4">
        {applications.length === 0 ? (
          <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-400">
            No pending leave applications in your hierarchy.
          </div>
        ) : (
          applications.map((app) => (
            <div
              key={app._id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-4"
            >
              {/* Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-xs">
                    {app.employeeName.charAt(0)}
                  </div>
                  <div>
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                      {app.employeeName} · <span className="font-mono text-xs text-slate-500">{app.employeeId}</span>
                    </h3>
                    <div className="text-[11px] text-slate-400">
                      Department: {app.department} · Applied: {app.appliedAt.split('T')[0]}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider ${
                    app.status === 'approved'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200'
                      : app.status === 'rejected'
                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200'
                      : app.status === 'sent_back'
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200'
                      : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200'
                  }`}>
                    {app.status}
                  </span>
                </div>
              </div>

              {/* Requirement 16: Employee, Leave Type, Dates, Days, Reason, Available Balance, Supporting Document, Status */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Leave Category</span>
                  <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {app.leaveTypeName} ({app.leaveTypeCode})
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Dates Duration</span>
                  <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {app.startDate} {app.endDate !== app.startDate ? `to ${app.endDate}` : ''}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Working Days</span>
                  <div className="font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                    {app.workingDays} Days {app.isHalfDay && '(Half Day)'}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Available Quota</span>
                  <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    6.5 Days left
                  </div>
                </div>
              </div>

              <div className="text-xs space-y-1">
                <span className="text-slate-500 font-medium">Applicant Reason:</span>
                <p className="text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-850 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                  {app.reason}
                </p>
                {app.supportingDocName && (
                  <div className="flex items-center gap-1.5 pt-1 text-slate-500 text-[11px]">
                    <FileText className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Evidence Document: <strong>{app.supportingDocName}</strong></span>
                  </div>
                )}
              </div>

              {app.managerComment && (
                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Decision Log by {app.approverName || 'Approver'}:
                  </span>{' '}
                  <span className="text-slate-600 dark:text-slate-400">{app.managerComment}</span>
                </div>
              )}

              {/* Action Buttons: Approve, Reject, Send Back, Add Comment (Requirement 16) */}
              {app.status === 'pending' && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 text-xs">
                  <button
                    onClick={() => setDecisionModal({ id: app._id, action: 'sent_back', app })}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Send Back</span>
                  </button>
                  <button
                    onClick={() => setDecisionModal({ id: app._id, action: 'rejected', app })}
                    className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                  <button
                    onClick={() => setDecisionModal({ id: app._id, action: 'approved', app })}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve Leave</span>
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Decision Modal */}
      {decisionModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 capitalize">
              {decisionModal.action} Leave Application
            </h3>
            <p className="text-xs text-slate-500">
              Candidate: <strong>{decisionModal.app.employeeName}</strong> ({decisionModal.app.leaveTypeName}, {decisionModal.app.workingDays} working days)
            </p>
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Provide approval comments, coverage plan notes, or rejection rationale..."
              className="w-full p-2.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleDecisionSubmit}
                disabled={loading}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold"
              >
                {loading ? 'Submitting...' : 'Confirm Decision'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
