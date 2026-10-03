import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hrmsService } from '../../services/hrmsService';
import { X, Check, FileCheck2, AlertCircle, UploadCloud } from 'lucide-react';

interface RegularizeModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate?: string;
  onSuccess?: () => void;
}

export const RegularizeModal: React.FC<RegularizeModalProps> = ({
  isOpen,
  onClose,
  defaultDate = '2026-09-24',
  onSuccess
}) => {
  const { currentEmployee } = useAuth();
  const empId = currentEmployee?.employeeId || '';

  const [date, setDate] = useState(defaultDate);
  const [requestedCheckIn, setRequestedCheckIn] = useState('09:12');
  const [requestedCheckOut, setRequestedCheckOut] = useState('18:45');
  const [reason, setReason] = useState('Biometric turnstile power failure at North gate upon exit.');
  const [supportingDocName, setSupportingDocName] = useState('Visitor_Turnstile_Manual_Slip.jpg');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Please provide a legitimate reason for regularization.');
      return;
    }

    setLoading(true);
    try {
      await hrmsService.applyRegularization({
        employeeId: empId,
        date,
        requestedCheckIn,
        requestedCheckOut,
        reason,
        supportingDocName
      });
      onSuccess?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit regularization request');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900/60">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Apply Attendance Regularization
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

          {/* Original Attendance Display (Requirement 12) */}
          <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60">
            <span className="font-semibold text-amber-900 dark:text-amber-300 text-[11px] uppercase tracking-wider">
              Original Recorded Punch for Selected Date
            </span>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <div>
                <span className="text-slate-500">Original In:</span>{' '}
                <strong className="text-slate-800 dark:text-slate-200">09:12 AM</strong>
              </div>
              <div>
                <span className="text-slate-500">Original Out:</span>{' '}
                <strong className="text-rose-500">Missing Punch (—)</strong>
              </div>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Select Attendance Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Requested Check-In Time
              </label>
              <input
                type="time"
                value={requestedCheckIn}
                onChange={(e) => setRequestedCheckIn(e.target.value)}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 font-mono"
                required
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Requested Check-Out Time
              </label>
              <input
                type="time"
                value={requestedCheckOut}
                onChange={(e) => setRequestedCheckOut(e.target.value)}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 font-mono"
                required
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Justification & Reason *
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain the reason for missing punch, offsite client meeting, or technical malfunction..."
              className="w-full p-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500"
              required
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Supporting Proof / Document
            </label>
            <div className="p-3 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl flex items-center justify-between bg-slate-50 dark:bg-slate-850">
              <div className="flex items-center gap-2">
                <UploadCloud className="w-4 h-4 text-indigo-500" />
                <span className="text-slate-700 dark:text-slate-300 font-mono text-[11px]">
                  {supportingDocName}
                </span>
              </div>
              <span className="text-[10px] text-emerald-500 font-medium">Attached</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-700">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Approval Flow
            </span>
            <p className="text-slate-600 dark:text-slate-300 mt-0.5">
              Employee ({currentEmployee?.firstName}) → Reporting Manager ({currentEmployee?.reportingManagerName || '—'}) → HR Operations
            </p>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Submitting...' : 'Submit Regularization'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
