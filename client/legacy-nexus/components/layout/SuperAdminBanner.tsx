import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { ShieldAlert, ArrowLeft } from 'lucide-react';

export const SuperAdminBanner: React.FC = () => {
  const { currentUser, superAdminMode, switchSuperAdminMode } = useAuth();

  if (currentUser?.role !== 'super_admin' || superAdminMode !== 'employee') {
    return null;
  }

  return (
    <div className="bg-amber-500 text-slate-950 px-4 py-2 text-sm font-medium flex items-center justify-between shadow-sm border-b border-amber-600 transition-all">
      <div className="flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 text-slate-950 shrink-0" />
        <span>
          <strong className="font-semibold">Super Admin Simulation:</strong> You are currently previewing the application in <strong>Employee Mode</strong>.
        </span>
      </div>
      <button
        onClick={() => switchSuperAdminMode('admin')}
        className="flex items-center gap-1.5 px-3 py-1 bg-slate-950 hover:bg-slate-900 text-white rounded text-xs font-semibold tracking-wide uppercase shadow-sm transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Return to Admin Mode
      </button>
    </div>
  );
};
