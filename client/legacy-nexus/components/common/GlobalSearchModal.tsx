import React, { useState, useEffect } from 'react';
import { EMPLOYEES, DEPARTMENTS } from '../../data/mockData';
import { Employee } from '../../types/hrms';
import {
  Search,
  X,
  User,
  Building,
  FileSpreadsheet,
  Clock,
  Palmtree,
  ArrowRight
} from 'lucide-react';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectEmployee: (emp: Employee) => void;
  onNavigate: (tabId: string) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  onSelectEmployee,
  onNavigate
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        // toggle modal
      }
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!isOpen) return null;

  const q = query.toLowerCase();

  const matchedEmployees = EMPLOYEES.filter(
    (e) =>
      !q ||
      e.firstName.toLowerCase().includes(q) ||
      e.lastName.toLowerCase().includes(q) ||
      e.employeeId.toLowerCase().includes(q) ||
      e.departmentName.toLowerCase().includes(q) ||
      e.designationTitle.toLowerCase().includes(q)
  ).slice(0, 6);

  const quickNav = [
    { title: 'Statutory Muster Roll (Form II)', tab: 'muster-roll', icon: FileSpreadsheet },
    { title: 'Attendance Regularization Hub', tab: 'regularization', icon: Clock },
    { title: 'Biometric Machine Integrations (eSSL)', tab: 'integrations', icon: Clock },
    { title: 'Apply Leave Application', tab: 'apply-leave', icon: Palmtree },
    { title: 'Shift Management & Rosters', tab: 'shifts', icon: Clock },
  ].filter((item) => !q || item.title.toLowerCase().includes(q));

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-start justify-center p-4 pt-20 z-50">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-100">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <Search className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type employee name, ID, module, or report..."
            className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 focus:outline-hidden"
          />
          <button
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-3 space-y-4 text-xs">
          {/* Quick Actions */}
          {quickNav.length > 0 && (
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 block mb-1">
                Modules & Quick Navigation
              </span>
              <div className="space-y-1">
                {quickNav.map((n) => {
                  const Icon = n.icon;
                  return (
                    <button
                      key={n.tab}
                      onClick={() => {
                        onNavigate(n.tab);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <Icon className="w-4 h-4 text-indigo-500" />
                        <span>{n.title}</span>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Employees */}
          {matchedEmployees.length > 0 && (
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 block mb-1">
                Personnel Directory
              </span>
              <div className="space-y-1">
                {matchedEmployees.map((emp) => (
                  <button
                    key={emp._id}
                    onClick={() => {
                      onSelectEmployee(emp);
                      onClose();
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <img
                        src={emp.avatarUrl}
                        alt={emp.firstName}
                        className="w-7 h-7 rounded-full object-cover"
                      />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {emp.firstName} {emp.lastName}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {emp.employeeId} · {emp.designationTitle} · {emp.departmentName}
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
                      View Profile →
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="p-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-[11px] text-slate-400 text-right px-4">
          Press <kbd className="font-mono bg-slate-200 dark:bg-slate-800 px-1 py-0.5 rounded text-[10px]">ESC</kbd> to exit
        </div>
      </div>
    </div>
  );
};
