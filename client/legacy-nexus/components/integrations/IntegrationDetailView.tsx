import React, { useState } from 'react';
import { AttendanceIntegration, SyncRunLog } from '../../types/hrms';
import { hrmsService } from '../../services/hrmsService';
import {
  ArrowLeft,
  Cpu,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Database,
  Layers,
  Terminal,
  Activity,
  ShieldCheck,
  Pause,
  Play
} from 'lucide-react';

interface IntegrationDetailViewProps {
  integration: AttendanceIntegration;
  onBack: () => void;
}

export const IntegrationDetailView: React.FC<IntegrationDetailViewProps> = ({
  integration,
  onBack
}) => {
  const [integ, setInteg] = useState<AttendanceIntegration>(integration);
  const [logs, setLogs] = useState<SyncRunLog[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  React.useEffect(() => {
    hrmsService.getSyncLogs(integ._id).then(setLogs);
  }, [integ._id]);

  const handleManualSync = async () => {
    setIsSyncing(true);
    try {
      const res = await hrmsService.triggerSync(integ._id);
      setSyncFeedback(res.message);
      const updatedList = await hrmsService.getIntegrations();
      const updated = updatedList.find((i) => i._id === integ._id);
      if (updated) setInteg(updated);
      hrmsService.getSyncLogs(integ._id).then(setLogs);
      setTimeout(() => setSyncFeedback(null), 4000);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleTogglePause = async () => {
    const updated = await hrmsService.toggleIntegrationStatus(integ._id);
    setInteg(updated);
  };

  // Pipeline stages matching Requirement 21 exactly:
  // External Attendance Source -> Connector -> Data Mapper -> Validation -> Deduplication -> Employee Mapping -> Attendance Processing Engine -> Attendance Records -> Reports / Muster Roll
  const pipelineStages = [
    { title: 'External Source', sub: integ.vendor, icon: Database, bg: 'bg-blue-500/10 text-blue-500 border-blue-500/30' },
    { title: 'Connector', sub: integ.type.toUpperCase(), icon: Cpu, bg: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/30' },
    { title: 'Data Mapper', sub: 'Schema Normalizer', icon: Terminal, bg: 'bg-purple-500/10 text-purple-500 border-purple-500/30' },
    { title: 'Validation', sub: 'Checksum & Payload', icon: ShieldCheck, bg: 'bg-amber-500/10 text-amber-500 border-amber-500/30' },
    { title: 'Deduplication', sub: 'Timestamp delta <60s', icon: RefreshCw, bg: 'bg-orange-500/10 text-orange-500 border-orange-500/30' },
    { title: 'Employee Mapping', sub: 'Badge ID → Employee ID', icon: Activity, bg: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30' },
    { title: 'Processing Engine', sub: 'Shift Adherence', icon: Layers, bg: 'bg-indigo-500/10 text-indigo-500 border-indigo-500/30' },
    { title: 'Attendance Records', sub: 'Persistent Store', icon: Database, bg: 'bg-cyan-500/10 text-cyan-500 border-cyan-500/30' },
    { title: 'Muster Roll & Reports', sub: 'Live Analytics', icon: CheckCircle2, bg: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30' },
  ];

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              {integ.name}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Vendor: {integ.vendor} · Interface: {integ.type.toUpperCase()} · Timezone: {integ.config.timezone}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleTogglePause}
            className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            {integ.status === 'connected' ? (
              <>
                <Pause className="w-3.5 h-3.5 text-amber-500" />
                <span>Pause Polling</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-500" />
                <span>Resume Polling</span>
              </>
            )}
          </button>

          <button
            disabled={isSyncing}
            onClick={handleManualSync}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Trigger Sync Now'}</span>
          </button>
        </div>
      </div>

      {syncFeedback && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{syncFeedback}</span>
        </div>
      )}

      {/* KPI Stats Strip (Requirement 20) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <div className="text-[11px] text-slate-500 font-medium">Records Received</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            {integ.stats.recordsReceived.toLocaleString()}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <div className="text-[11px] text-emerald-600 font-medium">Successfully Imported</div>
          <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {integ.stats.imported.toLocaleString()}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <div className="text-[11px] text-rose-500 font-medium">Rejected Records</div>
          <div className="text-xl font-bold text-rose-500 mt-1">
            {integ.stats.rejected}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <div className="text-[11px] text-amber-500 font-medium">Duplicates Filtered</div>
          <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-1">
            {integ.stats.duplicate}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <div className="text-[11px] text-purple-500 font-medium">Unmapped Badges</div>
          <div className="text-xl font-bold text-purple-600 dark:text-purple-400 mt-1">
            {integ.stats.unmapped}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <div className="text-[11px] text-slate-500 font-medium">Execution Errors</div>
          <div className="text-xl font-bold text-slate-700 dark:text-slate-300 mt-1">
            {integ.stats.errors}
          </div>
        </div>
      </div>

      {/* Requirement 21: Data Processing Architecture Pipeline Diagram */}
      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              End-to-End Attendance Ingestion Pipeline
            </h2>
            <p className="text-xs text-slate-500">
              Real-time ETL architecture diagram from hardware capture to muster roll output
            </p>
          </div>
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 border border-emerald-200 dark:border-emerald-800">
            Pipeline Active · 0 Latency
          </span>
        </div>

        {/* Process Flow Diagram */}
        <div className="overflow-x-auto pb-2">
          <div className="flex items-center min-w-[980px] gap-2 pt-2">
            {pipelineStages.map((stage, idx) => {
              const Icon = stage.icon;
              return (
                <React.Fragment key={stage.title}>
                  <div className={`p-3 rounded-xl border flex-1 text-center bg-slate-50 dark:bg-slate-850/80 ${stage.bg}`}>
                    <div className="w-8 h-8 mx-auto rounded-lg bg-white dark:bg-slate-900 flex items-center justify-center shadow-xs mb-1.5">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="font-bold text-xs text-slate-900 dark:text-slate-100 truncate">
                      {stage.title}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                      {stage.sub}
                    </div>
                  </div>
                  {idx < pipelineStages.length - 1 && (
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>

      {/* Field Mapping Configuration & Connection Specs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm mb-3">
            Hardware Connection & Schedule
          </h3>
          <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            <div className="py-2.5 flex justify-between">
              <dt className="text-slate-500">Sync Schedule</dt>
              <dd className="font-semibold text-slate-800 dark:text-slate-200 capitalize">
                {integ.syncSchedule.replace(/_/g, ' ')}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between">
              <dt className="text-slate-500">API Endpoint URL</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 truncate max-w-[260px]">
                {integ.config.endpointUrl || `Host: ${integ.config.dbHost || integ.config.sftpHost}`}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between">
              <dt className="text-slate-500">API Secret Key / Token</dt>
              <dd className="font-mono text-slate-400">••••••••••••••••</dd>
            </div>
            <div className="py-2.5 flex justify-between">
              <dt className="text-slate-500">Timezone Context</dt>
              <dd className="font-medium text-slate-800 dark:text-slate-200">{integ.config.timezone}</dd>
            </div>
          </dl>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm mb-3">
            Source-to-Target Field Normalization
          </h3>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800 text-slate-400 text-[10px] uppercase font-semibold">
              <tr>
                <th className="p-2">Target Attribute</th>
                <th className="p-2">Device Source Key</th>
                <th className="p-2">Transformation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
              <tr>
                <td className="p-2 font-medium text-slate-800 dark:text-slate-200">employeeId</td>
                <td className="p-2 text-indigo-600 dark:text-indigo-400">{integ.config.fieldMapping.sourceEmpId}</td>
                <td className="p-2 text-slate-500">Regex Prefix</td>
              </tr>
              <tr>
                <td className="p-2 font-medium text-slate-800 dark:text-slate-200">punchTime</td>
                <td className="p-2 text-indigo-600 dark:text-indigo-400">{integ.config.fieldMapping.sourceTimestamp}</td>
                <td className="p-2 text-slate-500">ISO 8601 UTC Parse</td>
              </tr>
              <tr>
                <td className="p-2 font-medium text-slate-800 dark:text-slate-200">punchType</td>
                <td className="p-2 text-indigo-600 dark:text-indigo-400">{integ.config.fieldMapping.sourcePunchType}</td>
                <td className="p-2 text-slate-500">Map 0=IN, 1=OUT</td>
              </tr>
              <tr>
                <td className="p-2 font-medium text-slate-800 dark:text-slate-200">deviceId</td>
                <td className="p-2 text-indigo-600 dark:text-indigo-400">{integ.config.fieldMapping.sourceDeviceId}</td>
                <td className="p-2 text-slate-500">Direct String Trim</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Sync Execution History Log */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
            Sync Execution Runs & Audit History
          </h3>
          <span className="text-xs text-slate-400">Showing last {logs.length} polling intervals</span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {logs.map((log) => (
            <div key={log._id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    log.status === 'success' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600' : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600'
                  }`}>
                    {log.status}
                  </span>
                  <span className="font-mono text-slate-400">{log.timestamp}</span>
                </div>
                <p className="text-slate-700 dark:text-slate-300 mt-1">
                  {log.message}
                </p>
                {log.rawSample && (
                  <pre className="mt-1.5 p-2 rounded bg-slate-900 text-slate-200 font-mono text-[10px] overflow-x-auto">
                    {log.rawSample}
                  </pre>
                )}
              </div>

              <div className="text-right shrink-0 text-slate-500">
                <div>Read: <strong>{log.totalRead}</strong></div>
                <div>Processed: <strong className="text-emerald-600">{log.processed}</strong></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
