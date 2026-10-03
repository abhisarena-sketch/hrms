import React, { useState } from 'react';
import { Employee } from '../../types/hrms';
import {
  X,
  User,
  Briefcase,
  Phone,
  MapPin,
  HeartPulse,
  Calendar,
  Clock,
  Palmtree,
  FileText,
  Shield,
  CheckCircle2,
  AlertCircle,
  Building,
  Mail,
  Smartphone
} from 'lucide-react';

interface EmployeeProfileModalProps {
  employee: Employee | null;
  onClose: () => void;
  onRegularizeClick?: (empId: string) => void;
}

type TabType =
  | 'overview'
  | 'personal'
  | 'employment'
  | 'contact'
  | 'emergency'
  | 'attendance'
  | 'leave'
  | 'documents'
  | 'work'
  | 'activity';

export const EmployeeProfileModal: React.FC<EmployeeProfileModalProps> = ({
  employee,
  onClose,
  onRegularizeClick
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('overview');

  if (!employee) return null;

  const tabs: { id: TabType; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'personal', label: 'Personal Info' },
    { id: 'employment', label: 'Employment' },
    { id: 'contact', label: 'Contact & Address' },
    { id: 'emergency', label: 'Emergency Contacts' },
    { id: 'attendance', label: 'Attendance' },
    { id: 'leave', label: 'Leave Balances' },
    { id: 'documents', label: 'Documents' },
    { id: 'work', label: 'Work & Shift' },
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header with Hero Banner */}
        <div className="relative bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 p-6 text-white shrink-0">
          <button
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
            <img
              src={employee.avatarUrl}
              alt={employee.firstName}
              className="w-20 h-20 rounded-2xl object-cover ring-2 ring-white/30 shadow-md"
            />
            <div className="text-center sm:text-left flex-1">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <h2 className="text-xl font-bold tracking-tight">
                  {employee.firstName} {employee.lastName}
                </h2>
                <span className="text-xs px-2 py-0.5 rounded bg-indigo-500/30 text-indigo-300 font-mono border border-indigo-400/30">
                  {employee.employeeId}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 capitalize font-medium">
                  {employee.employmentStatus}
                </span>
              </div>
              <p className="text-sm text-slate-300 mt-1">
                {employee.designationTitle} · {employee.departmentName}
              </p>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 mt-2 text-xs text-slate-400">
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  {employee.locationName}
                </span>
                <span className="flex items-center gap-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  {employee.officialEmail}
                </span>
                <span className="flex items-center gap-1">
                  <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                  {employee.mobile}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 px-4 overflow-x-auto flex gap-1 shrink-0 scrollbar-none">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content Body */}
        <div className="p-6 overflow-y-auto flex-1 text-xs space-y-4">
          {activeTab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Reporting Manager</span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {employee.reportingManagerName || '—'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Date of Joining</span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {employee.dateOfJoining}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Shift</span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {employee.shiftName}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400 text-[11px]">Job Level</span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                    {employee.jobLevel}
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm mb-3">
                  Key Employment Highlights
                </h3>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">Business Unit</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-200">{employee.businessUnit}</dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">Cost Center</dt>
                    <dd className="font-mono text-slate-800 dark:text-slate-200">{employee.costCenter}</dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">Weekly Offs</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-200">{employee.weeklyOff.join(', ')}</dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <dt className="text-slate-500">Notice Period</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-200">{employee.noticePeriodDays} Days</dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          {activeTab === 'personal' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
                <span className="text-slate-500 font-medium">Date of Birth</span>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1">{employee.dateOfBirth}</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
                <span className="text-slate-500 font-medium">Gender</span>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1 capitalize">{employee.gender}</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
                <span className="text-slate-500 font-medium">Marital Status</span>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1 capitalize">{employee.maritalStatus}</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
                <span className="text-slate-500 font-medium">Blood Group</span>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1">{employee.bloodGroup}</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
                <span className="text-slate-500 font-medium">Nationality</span>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1">{employee.nationality}</p>
              </div>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
                <span className="text-slate-500 font-medium">Personal Email</span>
                <p className="text-slate-900 dark:text-slate-100 font-semibold mt-1">{employee.personalEmail}</p>
              </div>
            </div>
          )}

          {activeTab === 'employment' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                  <div className="text-slate-400">Date of Joining</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">{employee.dateOfJoining}</div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                  <div className="text-slate-400">Confirmation Date</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">{employee.confirmationDate || 'In Probation'}</div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                  <div className="text-slate-400">Employment Type</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1 capitalize">{employee.employmentType.replace('_', ' ')}</div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                  <div className="text-slate-400">HR Business Partner</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">{employee.hrManagerName || 'Kavita Krishnan'}</div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'contact' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-850">
                <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-2">Current Residential Address</h4>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {employee.addresses.current}, {employee.addresses.city}, {employee.addresses.state} - {employee.addresses.pincode}
                </p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-850">
                <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-2">Permanent Address</h4>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {employee.addresses.permanent}, {employee.addresses.city}, {employee.addresses.state} - {employee.addresses.pincode}
                </p>
              </div>
            </div>
          )}

          {activeTab === 'emergency' && (
            <div className="space-y-3">
              {employee.emergencyContacts.map((contact, idx) => (
                <div key={idx} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-850 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 text-sm">{contact.name}</div>
                    <div className="text-slate-500 mt-0.5">Relationship: {contact.relationship}</div>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-slate-900 dark:text-slate-100 font-semibold">{contact.mobile}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'attendance' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-slate-900 dark:text-slate-100">September 2026 Monthly Summary</h4>
                {onRegularizeClick && (
                  <button
                    onClick={() => onRegularizeClick(employee.employeeId)}
                    className="px-2.5 py-1 text-[11px] font-medium bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition-colors"
                  >
                    Raise Regularization
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800/60">
                  <div className="text-slate-500">Days Present</div>
                  <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">19.5</div>
                </div>
                <div className="p-3 bg-rose-50 dark:bg-rose-950/30 rounded-xl border border-rose-200 dark:border-rose-800/60">
                  <div className="text-slate-500">Days Absent</div>
                  <div className="text-xl font-bold text-rose-600 dark:text-rose-400 mt-1">0</div>
                </div>
                <div className="p-3 bg-indigo-50 dark:bg-indigo-950/30 rounded-xl border border-indigo-200 dark:border-indigo-800/60">
                  <div className="text-slate-500">Total Hours</div>
                  <div className="text-xl font-bold text-indigo-600 dark:text-indigo-400 mt-1">172h</div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'leave' && (
            <div className="space-y-3">
              <h4 className="font-semibold text-slate-900 dark:text-slate-100">Leave Quota (Annual 2026)</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Casual Leave (CL)</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">6.5 Days left</div>
                  <div className="text-[10px] text-slate-400">Total: 12.0 · Used: 4.5 · Pending: 1.0</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Sick Leave (SL)</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">7.0 Days left</div>
                  <div className="text-[10px] text-slate-400">Total: 10.0 · Used: 3.0</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">Earned Leave (EL)</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">12.0 Days left</div>
                  <div className="text-[10px] text-slate-400">Total: 18.0 · Carry: 4.0</div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'documents' && (
            <div className="space-y-2.5">
              {([] as { title: string; name: string; date: string }[]).map((doc, i) => (
                <div key={i} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{doc.title}</div>
                      <div className="text-[11px] text-slate-400">{doc.name} · Verified on {doc.date}</div>
                    </div>
                  </div>
                  <button className="px-2.5 py-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
                    Download
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'work' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-850">
                <h4 className="font-semibold text-slate-900 dark:text-slate-100 mb-3">Shift Configuration</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-500">Assigned Shift</span>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{employee.shiftName}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Timings</span>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">09:00 AM - 06:00 PM</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Grace Period</span>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">15 Minutes</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Minimum Hours for Full Day</span>
                    <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">8.0 Hours</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'activity' && (
            <div className="space-y-3">
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex items-center justify-between shrink-0">
          <span className="text-[11px] text-slate-500">
            System Record ID: {employee._id}
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 font-medium rounded-lg text-xs transition-colors cursor-pointer"
          >
            Close Profile
          </button>
        </div>
      </div>
    </div>
  );
};
