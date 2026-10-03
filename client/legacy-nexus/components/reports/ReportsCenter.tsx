import React, { useState } from 'react';
import { DEPARTMENTS, LOCATIONS, EMPLOYEES } from '../../data/mockData';
import {
  FileText,
  Download,
  Filter,
  Calendar,
  Clock,
  CheckCircle2,
  FileSpreadsheet,
  Users,
  Palmtree,
  Cpu,
  ScrollText
} from 'lucide-react';

interface ReportsCenterProps {
  onOpenMusterRoll: () => void;
}

type ReportType =
  | 'attendance'
  | 'leave'
  | 'employee'
  | 'shift'
  | 'workflow'
  | 'integration'
  | 'audit';

export const ReportsCenter: React.FC<ReportsCenterProps> = ({ onOpenMusterRoll }) => {
  const [activeReport, setActiveReport] = useState<ReportType>('attendance');
  const [selectedDept, setSelectedDept] = useState('all');
  const [selectedLoc, setSelectedLoc] = useState('all');
  const [dateRange, setDateRange] = useState('Current Month (Sep 2026)');
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);

  const reportCards: { id: ReportType; title: string; desc: string; icon: any }[] = [
    { id: 'attendance', title: 'Attendance Reports', desc: 'Daily punch logs, working hours, and late arrival tallies', icon: Clock },
    { id: 'leave', title: 'Leave Reports', desc: 'Leave utilization, balance ledgers, and encashment forecasts', icon: Palmtree },
    { id: 'employee', title: 'Employee Reports', desc: 'Headcount distribution, joiners, attrition, and tenure', icon: Users },
    { id: 'shift', title: 'Shift Reports', desc: 'Roster coverage, night shift allowance, and weekend rotations', icon: Calendar },
    { id: 'workflow', title: 'Workflow & SLA Reports', desc: 'Manager approval turnaround times and bottlenecks', icon: FileText },
    { id: 'integration', title: 'Integration Reports', desc: 'Biometric hardware sync success rates, errors, and unmapped logs', icon: Cpu },
    { id: 'audit', title: 'Audit Trail Reports', desc: 'Compliance exports of user actions and record edits', icon: ScrollText },
  ];

  const handleExport = (format: string) => {
    setDownloadMsg(`Generating ${activeReport.toUpperCase()}_REPORT_SEP2026.${format.toLowerCase()}...`);
    setTimeout(() => setDownloadMsg(null), 3000);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            Enterprise Reporting Center
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Generate and export custom workforce analytics, statutory compliance rolls, and audit summaries
          </p>
        </div>

        <button
          onClick={onOpenMusterRoll}
          className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Open Full Muster Roll</span>
        </button>
      </div>

      {downloadMsg && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{downloadMsg}</span>
        </div>
      )}

      {/* Report Categories (Requirement 17) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {reportCards.map((rc) => {
          const Icon = rc.icon;
          const isActive = activeReport === rc.id;
          return (
            <button
              key={rc.id}
              onClick={() => setActiveReport(rc.id)}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                isActive
                  ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 ring-1 ring-indigo-500'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
              }`}
            >
              <Icon className={`w-4 h-4 mb-2 ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`} />
              <div className={`font-semibold text-xs ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-800 dark:text-slate-200'}`}>
                {rc.title}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter Row & Export Controls */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-400 mb-1">Period</label>
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
              className="py-1.5 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
            >
              <option>Current Month (Sep 2026)</option>
              <option>Last Month (Aug 2026)</option>
              <option>Q3 2026 (Jul-Sep)</option>
              <option>Year-to-Date (2026)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-400 mb-1">Department</label>
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="py-1.5 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
            >
              <option value="all">All Departments</option>
              {DEPARTMENTS.map((d) => (
                <option key={d._id} value={d._id}>{d.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-400 mb-1">Location</label>
            <select
              value={selectedLoc}
              onChange={(e) => setSelectedLoc(e.target.value)}
              className="py-1.5 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
            >
              <option value="all">All Locations</option>
              {LOCATIONS.map((l) => (
                <option key={l._id} value={l._id}>{l.name}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Export Buttons (Requirement 17: Excel, CSV, PDF) */}
        <div className="flex items-center gap-2 pt-2 sm:pt-0">
          <button
            onClick={() => handleExport('xlsx')}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
          <button
            onClick={() => handleExport('csv')}
            className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <span>CSV</span>
          </button>
          <button
            onClick={() => handleExport('pdf')}
            className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Preview Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center">
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm capitalize">
            {activeReport} Report Sample Output (First 10 Records)
          </h3>
          <span className="text-[11px] text-slate-400">Total Matched Records: 486</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase tracking-wider text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Employee ID</th>
                <th className="py-3 px-4">Employee Name</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Work Location</th>
                <th className="py-3 px-4">Working Days</th>
                <th className="py-3 px-4">Present Days</th>
                <th className="py-3 px-4">Absent Days</th>
                <th className="py-3 px-4">Avg Logged Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {EMPLOYEES.slice(0, 10).map((emp) => (
                <tr key={emp._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 font-mono font-medium text-indigo-600 dark:text-indigo-400">
                    {emp.employeeId}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {emp.firstName} {emp.lastName}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                    {emp.departmentName}
                  </td>
                  <td className="py-2.5 px-4 text-slate-500">
                    {emp.locationName}
                  </td>
                  <td className="py-2.5 px-4 font-semibold text-slate-800 dark:text-slate-200">
                    21
                  </td>
                  <td className="py-2.5 px-4 font-bold text-emerald-600">
                    19.5
                  </td>
                  <td className="py-2.5 px-4 text-rose-500">
                    0.5
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200">
                    8.8h / day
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
