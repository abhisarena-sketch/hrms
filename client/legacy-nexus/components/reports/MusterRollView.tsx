import React, { useState, useEffect } from 'react';
import { hrmsService } from '../../services/hrmsService';
import { CURRENT_ORG, DEPARTMENTS, LOCATIONS, SHIFTS } from '../../data/mockData';
import { AttendanceRecord, AttendanceStatusCode, Employee } from '../../types/hrms';
import {
  FileSpreadsheet,
  Download,
  Filter,
  Search,
  Calendar,
  X,
  Clock,
  CheckCircle2,
  Info,
  Layers,
  ArrowRight,
  ShieldCheck
} from 'lucide-react';

export const MusterRollView: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCell, setSelectedCell] = useState<{
    employee: Employee;
    day: number;
    statusCode: AttendanceStatusCode;
    record: AttendanceRecord;
  } | null>(null);
  const [exportNotification, setExportNotification] = useState<string | null>(null);

  const loadData = async () => {
    const res = await hrmsService.getMusterRollData({
      departmentId: departmentFilter,
      locationId: locationFilter,
      shiftId: shiftFilter,
      searchQuery
    });
    setData(res);
  };

  useEffect(() => {
    loadData();
    const unsub = hrmsService.subscribe(() => {
      loadData();
    });
    return unsub;
  }, [departmentFilter, locationFilter, shiftFilter, searchQuery]);

  const handleExport = (format: 'Excel' | 'CSV' | 'PDF') => {
    setExportNotification(`Generating & downloading Muster_Roll_Sept2026.${format === 'Excel' ? 'xlsx' : format === 'CSV' ? 'csv' : 'pdf'}...`);
    setTimeout(() => setExportNotification(null), 3500);
  };

  const getCodeStyle = (code: AttendanceStatusCode) => {
    switch (code) {
      case 'P':
        return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold';
      case 'A':
        return 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 font-extrabold';
      case 'HD':
        return 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold';
      case 'WO':
        return 'bg-slate-100 dark:bg-slate-800 text-slate-400 font-medium';
      case 'H':
        return 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 font-bold';
      case 'CL':
      case 'SL':
      case 'EL':
      case 'PL':
        return 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold';
      case 'LOP':
        return 'bg-red-200 dark:bg-red-950 text-red-900 dark:text-red-200 font-black';
      case 'WFH':
        return 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 font-bold';
      case 'OD':
        return 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 font-bold';
      case 'REG':
        return 'bg-emerald-200 dark:bg-emerald-900 text-emerald-950 dark:text-emerald-100 font-extrabold border border-emerald-400';
      case 'MP':
        return 'bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-300 font-black animate-pulse';
      default:
        return 'bg-slate-50 dark:bg-slate-800 text-slate-700';
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              Statutory Attendance Muster Roll Matrix
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Form II compliant muster roll · Organization: {CURRENT_ORG.name} · Period: September 2026 (Days 1–30)
          </p>
        </div>

        {/* Export Buttons: Excel, CSV, PDF (Requirement 18) */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => handleExport('Excel')}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel (.xlsx)</span>
          </button>
          <button
            onClick={() => handleExport('CSV')}
            className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <span>CSV</span>
          </button>
          <button
            onClick={() => handleExport('PDF')}
            className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <span>PDF Print</span>
          </button>
        </div>
      </div>

      {exportNotification && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{exportNotification}</span>
        </div>
      )}

      {/* Filter Bar (Requirement 18: Department, Location, Shift, Employee Search) */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employee by name / ID..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Departments ({DEPARTMENTS.length})</option>
              {DEPARTMENTS.map((d) => (
                <option key={d._id} value={d._id}>{d.name}</option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Locations ({LOCATIONS.length})</option>
              {LOCATIONS.map((l) => (
                <option key={l._id} value={l._id}>{l.name}</option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Shifts ({SHIFTS.length})</option>
              {SHIFTS.map((s) => (
                <option key={s._id} value={s._id}>{s.name} ({s.startTime}-{s.endTime})</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-500 px-1">
        <span className="font-semibold text-slate-700 dark:text-slate-300">Codes:</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-emerald-100 text-emerald-800 font-bold">P</span> Present</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-rose-100 text-rose-800 font-bold">A</span> Absent</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-amber-100 text-amber-800 font-bold">HD</span> Half Day</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-slate-100 text-slate-500 font-bold">WO</span> Weekly Off</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-purple-100 text-purple-800 font-bold">H</span> Holiday</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-blue-100 text-blue-800 font-bold">CL/SL</span> Leaves</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-cyan-100 text-cyan-800 font-bold">WFH</span> Work From Home</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-indigo-100 text-indigo-800 font-bold">OD</span> On Duty</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-orange-100 text-orange-800 font-bold">MP</span> Missing Punch</span>
        <span className="flex items-center gap-1"><span className="w-4 h-4 text-center rounded bg-emerald-200 text-emerald-950 font-bold">REG</span> Regularized</span>
        <span className="ml-auto text-slate-400 italic">💡 Click any cell to inspect punch and device IP log</span>
      </div>

      {/* Main Muster Roll Matrix Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <div className="overflow-x-auto max-h-[70vh]">
          <table className="w-full text-center text-xs border-collapse">
            <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase tracking-wider text-[10px] font-bold sticky top-0 z-20 shadow-xs">
              <tr>
                {/* Frozen Columns: Employee Info */}
                <th className="py-2.5 px-3 text-left sticky left-0 z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 min-w-[190px]">
                  Employee & ID
                </th>
                <th className="py-2.5 px-2 text-left sticky left-[190px] z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 min-w-[100px] hidden sm:table-cell">
                  Department
                </th>

                {/* Date Columns 1 to 30 */}
                {data?.days.map((dayNum: number) => {
                  const dayOfWeek = new Date(2026, 8, dayNum).getDay();
                  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
                  return (
                    <th
                      key={dayNum}
                      className={`py-2 px-1 border-r border-slate-200 dark:border-slate-700 min-w-[28px] ${
                        isWeekend ? 'bg-slate-200/80 dark:bg-slate-850' : ''
                      }`}
                    >
                      {dayNum.toString().padStart(2, '0')}
                    </th>
                  );
                })}

                {/* Summary Columns (Requirement 18) */}
                <th className="py-2.5 px-2 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-bold border-l border-slate-200 dark:border-slate-700 min-w-[40px]">
                  P
                </th>
                <th className="py-2.5 px-2 bg-rose-50/80 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 font-bold min-w-[36px]">
                  A
                </th>
                <th className="py-2.5 px-2 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-bold min-w-[36px]">
                  HD
                </th>
                <th className="py-2.5 px-2 bg-slate-100 dark:bg-slate-800 text-slate-500 min-w-[36px]">
                  WO
                </th>
                <th className="py-2.5 px-2 bg-purple-50/80 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 min-w-[36px]">
                  H
                </th>
                <th className="py-2.5 px-2 bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 min-w-[36px]">
                  Leave
                </th>
                <th className="py-2.5 px-2 bg-cyan-50/80 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 min-w-[36px]">
                  WFH
                </th>
                <th className="py-2.5 px-2 min-w-[44px]">Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data?.rows.map((row: any) => (
                <tr key={row.employee._id} className="hover:bg-slate-50 dark:hover:bg-slate-850/60 transition-colors">
                  {/* Frozen Employee Column */}
                  <td className="py-2 px-3 text-left sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap shadow-xs">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 text-xs">
                      {row.employee.firstName} {row.employee.lastName}
                    </div>
                    <div className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                      {row.employee.employeeId}
                    </div>
                  </td>
                  <td className="py-2 px-2 text-left sticky left-[190px] z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap text-slate-500 text-[11px] hidden sm:table-cell shadow-xs">
                    {row.employee.departmentName}
                  </td>

                  {/* Day Cells 1-30 */}
                  {row.dayCells.map((cell: any) => (
                    <td
                      key={cell.day}
                      onClick={() =>
                        setSelectedCell({
                          employee: row.employee,
                          day: cell.day,
                          statusCode: cell.statusCode,
                          record: cell.record
                        })
                      }
                      className={`p-0.5 border-r border-slate-100 dark:border-slate-800 cursor-pointer hover:scale-110 hover:z-20 transition-transform ${getCodeStyle(
                        cell.statusCode
                      )}`}
                      title={`${row.employee.firstName} - Day ${cell.day}: ${cell.statusCode} (Click to inspect)`}
                    >
                      <span className="text-[10px] font-bold block leading-6">
                        {cell.statusCode}
                      </span>
                    </td>
                  ))}

                  {/* Summary Columns (Requirement 18) */}
                  <td className="py-2 px-1 font-bold text-emerald-600 dark:text-emerald-400 border-l border-slate-200 dark:border-slate-700 bg-emerald-50/20">
                    {row.summary.present}
                  </td>
                  <td className="py-2 px-1 font-bold text-rose-500 bg-rose-50/20">
                    {row.summary.absent}
                  </td>
                  <td className="py-2 px-1 text-amber-600 bg-amber-50/20">
                    {row.summary.halfDay}
                  </td>
                  <td className="py-2 px-1 text-slate-400">
                    {row.summary.weeklyOff}
                  </td>
                  <td className="py-2 px-1 text-purple-600">
                    {row.summary.holiday}
                  </td>
                  <td className="py-2 px-1 font-semibold text-blue-600">
                    {row.summary.leave}
                  </td>
                  <td className="py-2 px-1 text-cyan-600">
                    {row.summary.wfh}
                  </td>
                  <td className="py-2 px-1 font-bold text-slate-800 dark:text-slate-200 text-[11px]">
                    {row.summary.totalWorkingHours}h
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Attendance Cell Inspector Modal (Requirement 18: Clicking a cell should open attendance details for that employee/date) */}
      {selectedCell && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                  Daily Attendance Punch Details
                </h3>
                <p className="text-xs text-slate-400">
                  Date: 2026-09-{selectedCell.day.toString().padStart(2, '0')}
                </p>
              </div>
              <button
                onClick={() => setSelectedCell(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-850 rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {selectedCell.employee.firstName} {selectedCell.employee.lastName}
                </div>
                <div className="text-slate-500 font-mono text-[11px]">
                  {selectedCell.employee.employeeId} · {selectedCell.employee.departmentName}
                </div>
                <div className="mt-2 flex items-center justify-between pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                  <span className="text-slate-500">Muster Status:</span>
                  <span className="font-bold text-indigo-600 dark:text-indigo-400 text-sm">
                    {selectedCell.statusCode}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-400 text-[10px]">Punch In Time</span>
                  <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {selectedCell.record?.checkIn || 'No Punch Logged'}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-400 text-[10px]">Punch Out Time</span>
                  <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {selectedCell.record?.checkOut || 'No Punch Logged'}
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-850 border border-slate-100 dark:border-slate-800 space-y-1 text-slate-600 dark:text-slate-300">
                <div className="flex justify-between">
                  <span>Shift:</span>
                  <strong className="text-slate-800 dark:text-slate-200">{selectedCell.employee.shiftName}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Hours Logged:</span>
                  <strong className="text-emerald-600">{selectedCell.record?.workingHours || 0} Hours</strong>
                </div>
                <div className="flex justify-between">
                  <span>Device Terminal:</span>
                  <span className="font-mono">eSSL-BIO-HQ-01 (10.14.2.10)</span>
                </div>
                <div className="flex justify-between">
                  <span>Verification Type:</span>
                  <span className="text-indigo-600 dark:text-indigo-400 font-medium">Biometric Fingerprint Match</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedCell(null)}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
