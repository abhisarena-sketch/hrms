import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  LayoutDashboard,
  Users,
  Building2,
  Briefcase,
  MapPin,
  Clock,
  CalendarCheck,
  CalendarDays,
  FileCheck2,
  AlertTriangle,
  Cpu,
  Palmtree,
  PlusCircle,
  Scale,
  Inbox,
  FileSpreadsheet,
  FileText,
  Sliders,
  ShieldCheck,
  Bell,
  ScrollText,
  Settings,
  ChevronDown,
  ChevronRight,
  UserCheck,
  BookOpen,
  HelpCircle,
  X
} from 'lucide-react';

interface SidebarProps {
  currentTab: string;
  onNavigate: (tabId: string) => void;
  isOpen: boolean;
  onClose: () => void;
  pendingRegCount?: number;
  pendingLeaveCount?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onNavigate,
  isOpen,
  onClose,
  pendingRegCount = 2,
  pendingLeaveCount = 2
}) => {
  const { activeRole, currentUser, superAdminMode } = useAuth();

  // Collapsible submenus state
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    employeeCore: true,
    attendance: true,
    leave: true,
    reports: true,
    admin: false
  });

  const toggleSection = (section: string) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const isEmployeeExperience = activeRole === 'employee' || (currentUser?.role === 'super_admin' && superAdminMode === 'employee');

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-40 lg:hidden"
        />
      )}

      <aside
        className={`fixed top-0 bottom-0 left-0 z-40 w-64 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 flex flex-col border-r border-slate-200 dark:border-slate-800 transition-all duration-200 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Header / Brand in Sidebar */}
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-white shadow-xs">
              N
            </div>
            <div>
              <span className="font-bold text-slate-900 dark:text-white tracking-tight text-sm">NexusHRMS</span>
              <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">Enterprise Edition</div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white lg:hidden"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Navigation Items */}
        <div className="flex-1 overflow-y-auto py-3 px-3 space-y-4 text-xs font-medium scrollbar-thin">
          {/* Main Experience: Employee Mode */}
          {isEmployeeExperience ? (
            <div className="space-y-1">
              <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Self Service Portal
              </div>

              <button
                onClick={() => { onNavigate('emp-dashboard'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'emp-dashboard'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                <span>My Dashboard</span>
              </button>

              <button
                onClick={() => { onNavigate('my-attendance'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'my-attendance'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0" />
                <span>My Attendance Clock</span>
              </button>

              <button
                onClick={() => { onNavigate('attendance-calendar'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'attendance-calendar'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <CalendarDays className="w-4 h-4 shrink-0" />
                <span>Attendance Calendar</span>
              </button>

              <button
                onClick={() => { onNavigate('regularization'); onClose(); }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'regularization'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <FileCheck2 className="w-4 h-4 shrink-0" />
                  <span>Regularize Attendance</span>
                </div>
                {pendingRegCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold">
                    {pendingRegCount}
                  </span>
                )}
              </button>

              <div className="pt-2 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Leaves & Balance
              </div>

              <button
                onClick={() => { onNavigate('apply-leave'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'apply-leave'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                <span>Apply Leave</span>
              </button>

              <button
                onClick={() => { onNavigate('leave-dashboard'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'leave-dashboard'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Palmtree className="w-4 h-4 shrink-0" />
                <span>Leave Balance & History</span>
              </button>

              <button
                onClick={() => { onNavigate('holidays'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'holidays'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <CalendarCheck className="w-4 h-4 shrink-0" />
                <span>Holiday Calendar</span>
              </button>
            </div>
          ) : (
            /* Admin & Manager Experience (Requirement 6) */
            <>
              {/* Primary Dashboard */}
              <button
                onClick={() => { onNavigate('dashboard'); onClose(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                  currentTab === 'dashboard'
                    ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                <span>{activeRole === 'manager' ? 'Manager Dashboard' : 'Admin Dashboard'}</span>
              </button>

              {/* Employee Core */}
              <div className="space-y-1">
                <button
                  onClick={() => toggleSection('employeeCore')}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-wider">Employee Core</span>
                  {openSections.employeeCore ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>

                {openSections.employeeCore && (
                  <div className="pl-2 space-y-0.5 border-l border-slate-200 dark:border-slate-800 ml-3">
                    <button
                      onClick={() => { onNavigate('employees'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'employees' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Employees Directory</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('departments'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'departments' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Departments</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('designations'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'designations' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Briefcase className="w-3.5 h-3.5" />
                      <span>Designations</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('locations'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'locations' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Locations</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('shifts'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'shifts' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Shift Management</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Attendance */}
              <div className="space-y-1">
                <button
                  onClick={() => toggleSection('attendance')}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-wider">Attendance</span>
                  {openSections.attendance ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>

                {openSections.attendance && (
                  <div className="pl-2 space-y-0.5 border-l border-slate-200 dark:border-slate-800 ml-3">
                    <button
                      onClick={() => { onNavigate('attendance-dashboard'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'attendance-dashboard' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <LayoutDashboard className="w-3.5 h-3.5" />
                      <span>Attendance Dashboard</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('my-attendance'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'my-attendance' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>My Attendance</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('attendance-calendar'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'attendance-calendar' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <CalendarDays className="w-3.5 h-3.5" />
                      <span>Attendance Calendar</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('regularization'); onClose(); }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'regularization' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Regularization</span>
                      </div>
                      {pendingRegCount > 0 && (
                        <span className="px-1.5 py-0.2 text-[9px] rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold">
                          {pendingRegCount}
                        </span>
                      )}
                    </button>
                    <button
                      onClick={() => { onNavigate('attendance-exceptions'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'attendance-exceptions' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      <span>Attendance Exceptions</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('integrations'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'integrations' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Cpu className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Machine Integrations</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Leave */}
              <div className="space-y-1">
                <button
                  onClick={() => toggleSection('leave')}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-wider">Leave Management</span>
                  {openSections.leave ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>

                {openSections.leave && (
                  <div className="pl-2 space-y-0.5 border-l border-slate-200 dark:border-slate-800 ml-3">
                    <button
                      onClick={() => { onNavigate('leave-dashboard'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'leave-dashboard' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <LayoutDashboard className="w-3.5 h-3.5" />
                      <span>Leave Dashboard</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('apply-leave'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'apply-leave' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>Apply Leave</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('leave-approvals'); onClose(); }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'leave-approvals' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Inbox className="w-3.5 h-3.5" />
                        <span>Pending Approvals</span>
                      </div>
                      {pendingLeaveCount > 0 && (
                        <span className="px-1.5 py-0.2 text-[9px] rounded-full bg-rose-500/20 text-rose-600 dark:text-rose-400 font-bold">
                          {pendingLeaveCount}
                        </span>
                      )}
                    </button>
                    <button
                      onClick={() => { onNavigate('holidays'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'holidays' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <CalendarCheck className="w-3.5 h-3.5" />
                      <span>Leave & Holidays Calendar</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Reports & Muster Roll */}
              <div className="space-y-1">
                <button
                  onClick={() => toggleSection('reports')}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-wider">Reports</span>
                  {openSections.reports ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>

                {openSections.reports && (
                  <div className="pl-2 space-y-0.5 border-l border-slate-200 dark:border-slate-800 ml-3">
                    <button
                      onClick={() => { onNavigate('muster-roll'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'muster-roll' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="font-medium text-emerald-700 dark:text-emerald-300">Muster Roll</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('reports-dashboard'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'reports-dashboard' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Reports Center</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Administration & Governance */}
              <div className="space-y-1">
                <button
                  onClick={() => toggleSection('admin')}
                  className="w-full flex items-center justify-between px-3 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-wider">Administration</span>
                  {openSections.admin ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>

                {openSections.admin && (
                  <div className="pl-2 space-y-0.5 border-l border-slate-200 dark:border-slate-800 ml-3">
                    <button
                      onClick={() => { onNavigate('audit-logs'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'audit-logs' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <ScrollText className="w-3.5 h-3.5" />
                      <span>Audit Logs</span>
                    </button>
                    <button
                      onClick={() => { onNavigate('system-settings'); onClose(); }}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                        currentTab === 'system-settings' ? 'bg-indigo-50 dark:bg-indigo-600/30 text-indigo-600 dark:text-indigo-400 font-semibold' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>System Settings</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer in Sidebar */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              MongoDB Backend Bridge: <span className="text-emerald-600 dark:text-emerald-400 font-medium">Ready</span>
            </span>
          </div>
        </div>
      </aside>
    </>
  );
};
