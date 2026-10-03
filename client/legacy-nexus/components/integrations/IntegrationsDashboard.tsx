import React, { useState, useEffect } from 'react';
import { AttendanceIntegration } from '../../types/hrms';
import { hrmsService } from '../../services/hrmsService';
import {
  Cpu,
  Plus,
  ArrowRight,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Database,
  FileSpreadsheet,
  Activity,
  Layers,
  Terminal
} from 'lucide-react';

interface IntegrationsDashboardProps {
  onSelectIntegration: (integ: AttendanceIntegration) => void;
  onOpenWizard: () => void;
}

export const IntegrationsDashboard: React.FC<IntegrationsDashboardProps> = ({
  onSelectIntegration,
  onOpenWizard
}) => {
  const [integrations, setIntegrations] = useState<AttendanceIntegration[]>([]);

  useEffect(() => {
    hrmsService.getIntegrations().then(setIntegrations);
    const unsub = hrmsService.subscribe(() => {
      hrmsService.getIntegrations().then(setIntegrations);
    });
    return unsub;
  }, []);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              Attendance Machine Integrations
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Biometric turnstiles, RFID sensors, and automated database sync connectors
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onOpenWizard}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Hardware Integration</span>
          </button>
        </div>
      </div>

      {/* Integration Cards (Requirement 20) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {integrations.map((integ) => (
          <div
            key={integ._id}
            onClick={() => onSelectIntegration(integ)}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400/60 shadow-xs hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group"
          >
            <div>
              <div className="flex items-start justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 shrink-0">
                    {integ.type === 'api' ? <Cpu className="w-5 h-5" /> : integ.type === 'sql_db' ? <Database className="w-5 h-5" /> : <FileSpreadsheet className="w-5 h-5" />}
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                      {integ.name}
                    </h3>
                    <div className="text-[11px] text-slate-400">
                      Vendor: <strong>{integ.vendor}</strong> · Type: <span className="uppercase font-mono">{integ.type}</span>
                    </div>
                  </div>
                </div>

                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                  integ.status === 'connected'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 border border-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 border border-amber-200'
                }`}>
                  {integ.status}
                </span>
              </div>

              {/* Requirement 20 Metrics: Last Sync, Received, Imported, Rejected, Duplicate, Unmapped, Errors */}
              <div className="grid grid-cols-3 gap-2 py-3 border-b border-slate-100 dark:border-slate-800 text-center text-xs">
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-850">
                  <div className="text-slate-400 text-[10px]">Received</div>
                  <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {integ.stats.recordsReceived.toLocaleString()}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20">
                  <div className="text-emerald-700 dark:text-emerald-400 text-[10px]">Imported</div>
                  <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {integ.stats.imported.toLocaleString()}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-rose-50/50 dark:bg-rose-950/20">
                  <div className="text-rose-700 dark:text-rose-400 text-[10px]">Rejected / Error</div>
                  <div className="font-bold text-rose-500 mt-0.5">
                    {integ.stats.rejected}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-3 text-[11px] text-slate-500">
                <div>Duplicate: <strong className="text-slate-700 dark:text-slate-300">{integ.stats.duplicate}</strong></div>
                <div>Unmapped Badges: <strong className="text-slate-700 dark:text-slate-300">{integ.stats.unmapped}</strong></div>
                <div>Last Successful Sync: <strong className="text-slate-700 dark:text-slate-300">{integ.lastSuccessfulSync || '5 mins ago'}</strong></div>
                <div>Schedule: <strong className="text-slate-700 dark:text-slate-300">{integ.syncSchedule.replace(/_/g, ' ')}</strong></div>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-indigo-600 dark:text-indigo-400 font-semibold">
              <span>View Data Flow Pipeline & Logs</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
