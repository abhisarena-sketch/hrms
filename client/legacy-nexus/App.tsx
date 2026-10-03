import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { Navbar } from './components/layout/Navbar';
import { Sidebar } from './components/layout/Sidebar';
import { SuperAdminBanner } from './components/layout/SuperAdminBanner';
import { LoginView } from './components/auth/LoginView';
import { AdminDashboard } from './components/dashboard/AdminDashboard';
import { EmployeeDashboard } from './components/dashboard/EmployeeDashboard';
import { EmployeeList } from './components/employee/EmployeeList';
import { EmployeeProfileModal } from './components/employee/EmployeeProfileModal';
import { AddEmployeeWizard } from './components/employee/AddEmployeeWizard';
import { AttendanceDashboard } from './components/attendance/AttendanceDashboard';
import { MyAttendance } from './components/attendance/MyAttendance';
import { AttendanceCalendar } from './components/attendance/AttendanceCalendar';
import { RegularizationView } from './components/regularization/RegularizationView';
import { RegularizeModal } from './components/regularization/RegularizeModal';
import { ShiftManagement } from './components/shift/ShiftManagement';
import { LeaveDashboard } from './components/leave/LeaveDashboard';
import { ApplyLeaveModal } from './components/leave/ApplyLeaveModal';
import { LeaveApprovalView } from './components/leave/LeaveApprovalView';
import { ReportsCenter } from './components/reports/ReportsCenter';
import { MusterRollView } from './components/reports/MusterRollView';
import { IntegrationsDashboard } from './components/integrations/IntegrationsDashboard';
import { IntegrationDetailView } from './components/integrations/IntegrationDetailView';
import { IntegrationSetupWizard } from './components/integrations/IntegrationSetupWizard';
import { AuditLogsView } from './components/admin/AuditLogsView';
import { HolidayCalendarView } from './components/admin/HolidayCalendarView';
import { SettingsView } from './components/admin/SettingsView';
import { GlobalSearchModal } from './components/common/GlobalSearchModal';
import { Employee, AttendanceIntegration } from './types/hrms';
import { EMPLOYEES } from './data/mockData';

const MainAppContent: React.FC = () => {
  const { currentUser, activeRole, superAdminMode, currentEmployee } = useAuth();

  // Navigation tab state
  const [currentTab, setCurrentTab] = useState<string>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Modals state
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [addEmployeeOpen, setAddEmployeeOpen] = useState(false);
  const [applyLeaveOpen, setApplyLeaveOpen] = useState(false);
  const [regularizeOpen, setRegularizeOpen] = useState(false);
  const [regularizeDefaultDate, setRegularizeDefaultDate] = useState('2026-09-24');
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const [selectedIntegration, setSelectedIntegration] = useState<AttendanceIntegration | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  if (!currentUser) {
    return <LoginView />;
  }

  const isEmployeeMode = activeRole === 'employee' || (currentUser.role === 'super_admin' && superAdminMode === 'employee');

  const handleNavigate = (tabId: string) => {
    if (tabId === 'employee-profile-self') {
      const emp = currentEmployee;
      setSelectedEmployee(emp);
      return;
    }
    if (tabId === 'leave' || tabId === 'apply-leave') {
      setApplyLeaveOpen(true);
      setCurrentTab('leave-dashboard');
      return;
    }
    setSelectedIntegration(null);
    setCurrentTab(tabId);
  };

  const handleOpenRegularizeForDate = (date: string) => {
    setRegularizeDefaultDate(date);
    setRegularizeOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors selection:bg-indigo-500 selection:text-white">
      {/* Super Admin Preview Banner (Requirement 5 & 32) */}
      <SuperAdminBanner />

      {/* Top Navbar */}
      <Navbar
        onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
        onNavigate={handleNavigate}
        onOpenSearch={() => setSearchOpen(true)}
      />

      <div className="flex-1 flex overflow-hidden">
        {/* Main Sidebar */}
        <Sidebar
          currentTab={currentTab}
          onNavigate={handleNavigate}
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        {/* Content Viewport */}
        <main className="flex-1 lg:pl-64 flex flex-col overflow-y-auto">
          <div className="p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
            {/* View routing based on currentTab & roles */}

            {/* Dashboard Routing */}
            {currentTab === 'dashboard' && (
              isEmployeeMode ? (
                <EmployeeDashboard
                  onNavigate={handleNavigate}
                  onOpenApplyLeave={() => setApplyLeaveOpen(true)}
                  onOpenRegularize={() => {
                    setRegularizeDefaultDate('2026-09-24');
                    setRegularizeOpen(true);
                  }}
                />
              ) : (
                <AdminDashboard
                  onNavigate={handleNavigate}
                  onOpenRegularization={() => setCurrentTab('regularization')}
                  onOpenLeaveApprovals={() => setCurrentTab('leave-approvals')}
                />
              )
            )}

            {currentTab === 'emp-dashboard' && (
              <EmployeeDashboard
                onNavigate={handleNavigate}
                onOpenApplyLeave={() => setApplyLeaveOpen(true)}
                onOpenRegularize={() => {
                  setRegularizeDefaultDate('2026-09-24');
                  setRegularizeOpen(true);
                }}
              />
            )}

            {/* Employee Core */}
            {(currentTab === 'employees' || currentTab === 'departments' || currentTab === 'designations' || currentTab === 'locations') && (
              <EmployeeList
                onSelectEmployee={(emp) => setSelectedEmployee(emp)}
                onOpenAddModal={() => setAddEmployeeOpen(true)}
              />
            )}

            {/* Attendance Modules */}
            {currentTab === 'attendance-dashboard' && (
              <AttendanceDashboard
                onNavigate={handleNavigate}
                onOpenRegularization={() => setCurrentTab('regularization')}
              />
            )}

            {currentTab === 'my-attendance' && (
              <MyAttendance
                onOpenRegularizeDate={handleOpenRegularizeForDate}
              />
            )}

            {currentTab === 'attendance-calendar' && (
              <AttendanceCalendar
                onSelectDate={handleOpenRegularizeForDate}
              />
            )}

            {currentTab === 'attendance-exceptions' && (
              <AttendanceDashboard
                onNavigate={handleNavigate}
                onOpenRegularization={() => setCurrentTab('regularization')}
              />
            )}

            {/* Regularization Hub */}
            {currentTab === 'regularization' && (
              <RegularizationView
                onOpenApplyModal={() => {
                  setRegularizeDefaultDate('2026-09-24');
                  setRegularizeOpen(true);
                }}
              />
            )}

            {/* Shift Management */}
            {currentTab === 'shifts' && (
              <ShiftManagement />
            )}

            {/* Leave Management */}
            {currentTab === 'leave-dashboard' && (
              <LeaveDashboard
                onOpenApplyModal={() => setApplyLeaveOpen(true)}
                onOpenApprovals={() => setCurrentTab('leave-approvals')}
              />
            )}

            {currentTab === 'leave-approvals' && (
              <LeaveApprovalView />
            )}

            {/* Reports & Muster Roll */}
            {currentTab === 'reports-dashboard' && (
              <ReportsCenter
                onOpenMusterRoll={() => setCurrentTab('muster-roll')}
              />
            )}

            {currentTab === 'muster-roll' && (
              <MusterRollView />
            )}

            {/* Hardware Machine Integrations */}
            {currentTab === 'integrations' && (
              selectedIntegration ? (
                <IntegrationDetailView
                  integration={selectedIntegration}
                  onBack={() => setSelectedIntegration(null)}
                />
              ) : (
                <IntegrationsDashboard
                  onSelectIntegration={(integ) => setSelectedIntegration(integ)}
                  onOpenWizard={() => setSetupWizardOpen(true)}
                />
              )
            )}

            {/* Administration & Governance */}
            {currentTab === 'audit-logs' && (
              <AuditLogsView />
            )}

            {currentTab === 'holidays' && (
              <HolidayCalendarView />
            )}

            {currentTab === 'system-settings' && (
              <SettingsView />
            )}
          </div>
        </main>
      </div>

      {/* Global Modals */}
      {selectedEmployee && (
        <EmployeeProfileModal
          employee={selectedEmployee}
          onClose={() => setSelectedEmployee(null)}
          onRegularizeClick={(empId) => {
            setSelectedEmployee(null);
            setRegularizeDefaultDate('2026-09-24');
            setRegularizeOpen(true);
          }}
        />
      )}

      {addEmployeeOpen && (
        <AddEmployeeWizard
          isOpen={addEmployeeOpen}
          onClose={() => setAddEmployeeOpen(false)}
          onSuccess={(emp) => {
            setSelectedEmployee(emp);
          }}
        />
      )}

      {applyLeaveOpen && (
        <ApplyLeaveModal
          isOpen={applyLeaveOpen}
          onClose={() => setApplyLeaveOpen(false)}
          onSuccess={() => {
            setCurrentTab('leave-dashboard');
          }}
        />
      )}

      {regularizeOpen && (
        <RegularizeModal
          isOpen={regularizeOpen}
          defaultDate={regularizeDefaultDate}
          onClose={() => setRegularizeOpen(false)}
          onSuccess={() => {
            setCurrentTab('regularization');
          }}
        />
      )}

      {setupWizardOpen && (
        <IntegrationSetupWizard
          isOpen={setupWizardOpen}
          onClose={() => setSetupWizardOpen(false)}
          onSuccess={(newInteg) => {
            setSelectedIntegration(newInteg);
          }}
        />
      )}

      {searchOpen && (
        <GlobalSearchModal
          isOpen={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectEmployee={(emp) => setSelectedEmployee(emp)}
          onNavigate={handleNavigate}
        />
      )}
    </div>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <MainAppContent />
      </AuthProvider>
    </ThemeProvider>
  );
}
