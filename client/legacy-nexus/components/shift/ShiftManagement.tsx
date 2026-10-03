import React, { useState } from 'react';
import { Shift, Department, OrgLocation } from '../../types/hrms';
import { hrmsService } from '../../services/hrmsService';
import { DEPARTMENTS, LOCATIONS, EMPLOYEES } from '../../data/mockData';
import {
  Clock,
  Users,
  Building,
  MapPin,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Plus,
  Sliders,
  Moon,
  Sun
} from 'lucide-react';

export const ShiftManagement: React.FC = () => {
  const [shifts, setShifts] = useState<Shift[]>(hrmsService.getShifts());
  const [assignModal, setAssignModal] = useState<Shift | null>(null);
  const [targetType, setTargetType] = useState<'employee' | 'department' | 'location' | 'bulk'>('department');
  const [targetId, setTargetId] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModal) return;

    const res = await hrmsService.assignShift(assignModal._id, targetType, targetId);
    setSuccessMsg(`Successfully assigned ${assignModal.name} to ${res.updatedCount} employees!`);
    setAssignModal(null);
    setShifts([...hrmsService.getShifts()]);
    setTimeout(() => setSuccessMsg(''), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Shift & Roster Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure working hours, grace periods, minimum full/half day thresholds, and bulk roster assignments
          </p>
        </div>
      </div>

      {successMsg && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Shifts Grid Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {shifts.map((shift) => (
          <div
            key={shift._id}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className={`p-2 rounded-xl ${shift.isOvernight ? 'bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400' : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'}`}>
                    {shift.isOvernight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                      {shift.name}
                    </h3>
                    <div className="text-[11px] font-mono text-slate-400">{shift.code}</div>
                  </div>
                </div>

                <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                  {shift.assignedCount} Employees
                </span>
              </div>

              {/* Shift Details (Requirement 13) */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs py-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <span className="text-slate-400 text-[11px]">Timings:</span>
                  <div className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                    {shift.startTime} – {shift.endTime}
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[11px]">Break Duration:</span>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {shift.breakMinutes} minutes
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[11px]">Grace Period:</span>
                  <div className="font-semibold text-amber-600 dark:text-amber-400 mt-0.5">
                    {shift.gracePeriodMinutes} minutes
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[11px]">Min Hours (Full / Half):</span>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {shift.minimumHoursForFullDay}h / {shift.minimumHoursForHalfDay}h
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[11px]">Weekly Offs:</span>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {shift.weeklyOff.join(', ')}
                  </div>
                </div>
                <div>
                  <span className="text-slate-400 text-[11px]">Overnight Shift:</span>
                  <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {shift.isOvernight ? 'Yes (Day Cross)' : 'No (Standard)'}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between">
              <span className="text-[11px] text-slate-400">
                Active roster rule
              </span>
              <button
                onClick={() => {
                  setAssignModal(shift);
                  setTargetType('department');
                  setTargetId('');
                }}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-xs shadow-xs transition-colors cursor-pointer"
              >
                Assign Shift →
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Assignment Modal (Requirement 13: Employee, Department, Location, Bulk) */}
      {assignModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Assign {assignModal.name}
            </h3>
            <p className="text-xs text-slate-500">
              Roster update applies from next working day. Turnstiles will validate grace periods against {assignModal.startTime}.
            </p>

            <form onSubmit={handleAssign} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assignment Level
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'department', label: 'Department' },
                    { id: 'location', label: 'Location' },
                    { id: 'employee', label: 'Individual Employee' },
                    { id: 'bulk', label: 'Organization Bulk' },
                  ].map((lvl) => (
                    <button
                      key={lvl.id}
                      type="button"
                      onClick={() => setTargetType(lvl.id as any)}
                      className={`p-2 rounded-lg border text-center transition-colors font-medium cursor-pointer ${
                        targetType === lvl.id
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 text-indigo-600 dark:text-indigo-400'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dynamic Target Selector */}
              {targetType === 'department' && (
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Select Department
                  </label>
                  <select
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d._id} value={d._id}>{d.name} ({d.employeeCount} staff)</option>
                    ))}
                  </select>
                </div>
              )}

              {targetType === 'location' && (
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Select Work Location
                  </label>
                  <select
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {LOCATIONS.map((l) => (
                      <option key={l._id} value={l._id}>{l.name} ({l.employeeCount} staff)</option>
                    ))}
                  </select>
                </div>
              )}

              {targetType === 'employee' && (
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Select Employee
                  </label>
                  <select
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {EMPLOYEES.map((emp) => (
                      <option key={emp.employeeId} value={emp.employeeId}>
                        {emp.firstName} {emp.lastName} ({emp.employeeId} - {emp.departmentName})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {targetType === 'bulk' && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 rounded-xl text-amber-800 dark:text-amber-300 text-[11px]">
                  ⚠️ This will mass-reassign all active employees organization-wide to <strong>{assignModal.name}</strong>.
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAssignModal(null)}
                  className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold"
                >
                  Confirm Assignment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
