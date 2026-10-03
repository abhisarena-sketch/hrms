import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { AttendanceRegularization, RegularizationStatus } from '../../types/hrms';
import {
  FileCheck2,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Clock,
  User,
  AlertCircle,
  FileText,
  Filter,
  Plus
} from 'lucide-react';

interface RegularizationViewProps {
  onOpenApplyModal: () => void;
}

export const RegularizationView: React.FC<RegularizationViewProps> = ({ onOpenApplyModal }) => {
  const { currentUser, activeRole } = useAuth();
  const [requests, setRequests] = useState<AttendanceRegularization[]>([]);
  const [selectedReq, setSelectedReq] = useState<AttendanceRegularization | null>(null);
  const [decisionModal, setDecisionModal] = useState<{
    id: string;
    action: 'approved' | 'rejected' | 'sent_back';
  } | null>(null);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');

  const loadData = async () => {
    const list = await hrmsService.getRegularizations();
    setRequests(list);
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
      await hrmsService.decideRegularization(
        decisionModal.id,
        decisionModal.action,
        comment,
        currentUser?.name || 'Manager',
        activeRole === 'super_admin' ? 'Super Admin' : activeRole === 'hr_admin' ? 'HR Admin' : 'Reporting Manager'
      );
      setDecisionModal(null);
      setComment('');
      loadData();
    } finally {
      setLoading(false);
    }
  };

  const filtered = requests.filter((r) => {
    if (statusFilter === 'all') return true;
    return r.status === statusFilter;
  });

  const canApprove = activeRole === 'super_admin' || activeRole === 'hr_admin' || activeRole === 'manager';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Attendance Regularization Hub
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Resolve turnstile discrepancies, missing punches, and transit adjustments
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onOpenApplyModal}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Apply Regularization</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 text-xs">
        <span className="text-slate-400 font-medium">Filter Status:</span>
        {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
          <button
            key={st}
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1 rounded-lg capitalize transition-colors font-medium cursor-pointer ${
              statusFilter === st
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-750'
            }`}
          >
            {st} ({st === 'all' ? requests.length : requests.filter((r) => r.status === st).length})
          </button>
        ))}
      </div>

      {/* Requests List */}
      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-400">
            No regularization requests found for this filter.
          </div>
        ) : (
          filtered.map((req) => (
            <div
              key={req._id}
              className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-xs">
                    {req.employeeName.charAt(0)}
                  </div>
                  <div>
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                      {req.employeeName} · <span className="font-mono text-xs text-slate-500">{req.employeeId}</span>
                    </h3>
                    <div className="text-[11px] text-slate-400">
                      Department: {req.department} · Attendance Date: <strong className="text-slate-700 dark:text-slate-300">{req.date}</strong>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider ${
                    req.status === 'approved'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                      : req.status === 'rejected'
                      ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                      : req.status === 'sent_back'
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800'
                      : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800'
                  }`}>
                    {req.status.replace('_', ' ')}
                  </span>
                </div>
              </div>

              {/* Requirement 12: The original attendance must remain visible side-by-side with requested */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                {/* Original Record Box */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Original Biometric Log
                  </span>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <div>
                      <span className="text-slate-500">Recorded Check-In:</span>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                        {req.originalCheckIn || 'Missing (—)'}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-500">Recorded Check-Out:</span>
                      <div className="font-mono font-semibold text-rose-500 mt-0.5">
                        {req.originalCheckOut || 'Missing Exit Punch'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Requested Adjustments */}
                <div className="p-3.5 rounded-xl bg-indigo-50/40 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900/60">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    Requested Turnstile Corrections
                  </span>
                  <div className="grid grid-cols-2 gap-2 mt-2">
                    <div>
                      <span className="text-slate-500">Requested Check-In:</span>
                      <div className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">
                        {req.requestedCheckIn} AM
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-500">Requested Check-Out:</span>
                      <div className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">
                        {req.requestedCheckOut} PM
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Reason & Supporting Attachment */}
              <div className="text-xs space-y-1">
                <span className="text-slate-500 font-medium">Justification:</span>
                <p className="text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-850 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                  {req.reason}
                </p>
                {req.supportingDocName && (
                  <div className="flex items-center gap-1.5 pt-1 text-slate-500 text-[11px]">
                    <FileText className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Evidence Attached: <strong>{req.supportingDocName}</strong></span>
                  </div>
                )}
              </div>

              {/* Multi-level Approval Trail (Requirement 12) */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
                  Approval Timeline: Employee → Reporting Manager → HR Operations
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {req.approvalHistory.map((hist, hIdx) => (
                    <div
                      key={hIdx}
                      className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] flex items-center gap-1.5"
                    >
                      <span className="font-semibold">{hist.approverRole}:</span>
                      <span>{hist.approverName}</span>
                      <span className={`font-medium ${
                        hist.status === 'approved' ? 'text-emerald-500' : hist.status === 'rejected' ? 'text-rose-500' : 'text-amber-500'
                      }`}>
                        ({hist.status})
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Actions for Manager / Admin */}
              {req.status === 'pending' && canApprove && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 text-xs">
                  <button
                    onClick={() => setDecisionModal({ id: req._id, action: 'sent_back' })}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Send Back</span>
                  </button>
                  <button
                    onClick={() => setDecisionModal({ id: req._id, action: 'rejected' })}
                    className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                  <button
                    onClick={() => setDecisionModal({ id: req._id, action: 'approved' })}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve Regularization</span>
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Decision Remarks Modal */}
      {decisionModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 capitalize">
              Confirm Regularization {decisionModal.action.replace('_', ' ')}
            </h3>
            <p className="text-xs text-slate-500">
              Provide manager approval remarks or notes that will be audited into the attendance record.
            </p>
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="e.g. Verified with offsite visitor entry register. Regularized."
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
                {loading ? 'Submitting...' : 'Submit Decision'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
