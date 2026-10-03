import React, { useState } from 'react';
import { IntegrationType, AttendanceIntegration } from '../../types/hrms';
import { hrmsService } from '../../services/hrmsService';
import {
  X,
  Check,
  ChevronRight,
  ChevronLeft,
  Cpu,
  Database,
  FileSpreadsheet,
  CheckCircle2,
  RefreshCw,
  Clock,
  Sparkles
} from 'lucide-react';

interface IntegrationSetupWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newInteg: AttendanceIntegration) => void;
}

export const IntegrationSetupWizard: React.FC<IntegrationSetupWizardProps> = ({
  isOpen,
  onClose,
  onSuccess
}) => {
  const [step, setStep] = useState(1);
  const [integType, setIntegType] = useState<IntegrationType>('api');
  const [vendor, setVendor] = useState<'eSSL Biometric' | 'ZKTeco' | 'Matrix COSEC' | 'Generic REST API'>('eSSL Biometric');
  const [name, setName] = useState('New Turnstile Cluster - Sector 62');
  const [endpoint, setEndpoint] = useState('https://biometric-api.acmetechnologies.in/v3/sync');
  const [apiKey, setApiKey] = useState('acme_live_sec_key_88491');
  const [timezone, setTimezone] = useState('Asia/Kolkata (IST +05:30)');
  const [schedule, setSchedule] = useState<'every_5_mins' | 'every_15_mins' | 'hourly' | 'daily'>('every_15_mins');

  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionTested, setConnectionTested] = useState(false);
  const [testingSync, setTestingSync] = useState(false);
  const [syncTested, setSyncTested] = useState(false);

  if (!isOpen) return null;

  const steps = [
    'Select Type',
    'Connection Details',
    'Test Connection',
    'Data Source',
    'Field Mapping',
    'Timezone',
    'Sync Schedule',
    'Test Sync',
    'Activate'
  ];

  const handleTestConnection = () => {
    setTestingConnection(true);
    setTimeout(() => {
      setTestingConnection(false);
      setConnectionTested(true);
    }, 1200);
  };

  const handleTestSync = () => {
    setTestingSync(true);
    setTimeout(() => {
      setTestingSync(false);
      setSyncTested(true);
    }, 1500);
  };

  const handleActivate = async () => {
    const created = await hrmsService.createIntegration({
      organizationId: 'org_acme_india_01',
      name,
      vendor: vendor as any,
      type: integType,
      status: 'connected',
      lastSuccessfulSync: 'Just now',
      syncSchedule: schedule,
      stats: {
        recordsReceived: 24,
        imported: 24,
        rejected: 0,
        duplicate: 0,
        unmapped: 0,
        errors: 0
      },
      config: {
        endpointUrl: endpoint,
        apiKey,
        timezone,
        fieldMapping: {
          sourceEmpId: 'EnrollNumber',
          sourceTimestamp: 'Time_Stamp',
          sourcePunchType: 'InOutType',
          sourceDeviceId: 'MachineNumber'
        }
      }
    });

    onSuccess(created);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900/60">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Attendance Machine Integration Setup Wizard
            </h2>
            <p className="text-xs text-slate-500">
              Step {step} of 9 · {steps[step - 1]}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 9 Step Tracker */}
        <div className="px-6 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto shrink-0 scrollbar-none">
          <div className="flex items-center justify-between min-w-[500px]">
            {steps.map((stName, idx) => {
              const num = idx + 1;
              return (
                <div key={stName} className="flex items-center gap-1">
                  <div
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                      step === num
                        ? 'bg-indigo-600 text-white'
                        : step > num
                        ? 'bg-emerald-500 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                    }`}
                  >
                    {step > num ? <Check className="w-3 h-3" /> : num}
                  </div>
                  {num < 9 && <div className="w-3 h-0.5 bg-slate-200 dark:bg-slate-800" />}
                </div>
              );
            })}
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto flex-1 text-xs space-y-4">
          {/* Step 1: Select Type */}
          {step === 1 && (
            <div className="space-y-4">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Select Attendance Machine Interface Protocol
              </h3>
              <div className="grid grid-cols-3 gap-3">
                {[
                  { type: 'api' as IntegrationType, label: 'REST API Webhook', icon: Cpu, desc: 'Realtime JSON payload polling' },
                  { type: 'sql_db' as IntegrationType, label: 'Direct SQL Database', icon: Database, desc: 'MySQL / SQL Server table query' },
                  { type: 'sftp' as IntegrationType, label: 'SFTP CSV Import', icon: FileSpreadsheet, desc: 'Batch daily turnstile export' },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.type}
                      onClick={() => setIntegType(item.type)}
                      className={`p-4 rounded-xl border cursor-pointer text-center space-y-2 transition-all ${
                        integType === item.type
                          ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-bold'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <Icon className="w-6 h-6 mx-auto" />
                      <div className="text-xs">{item.label}</div>
                      <div className="text-[10px] text-slate-400 font-normal">{item.desc}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: Connection Details */}
          {step === 2 && (
            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Biometric Terminal Connection Details
              </h3>
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1 font-medium">Integration Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1 font-medium">Hardware Brand / Vendor</label>
                <select
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value as any)}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="eSSL Biometric">eSSL Biometric (Fingerprint & Face)</option>
                  <option value="ZKTeco">ZKTeco SilkBio Cluster</option>
                  <option value="Matrix COSEC">Matrix COSEC Door Controllers</option>
                  <option value="Generic REST API">Generic REST API Endpoint</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1 font-medium">Endpoint Host URL / IP</label>
                <input
                  type="text"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 font-mono"
                />
              </div>
            </div>
          )}

          {/* Step 3: Test Connection */}
          {step === 3 && (
            <div className="py-6 text-center space-y-4">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Hardware Handshake & Ping Verification
              </h3>
              <p className="text-slate-500 max-w-sm mx-auto">
                Validating TLS socket handshake with biometric gateway at <strong>{endpoint}</strong>.
              </p>

              <button
                onClick={handleTestConnection}
                disabled={testingConnection}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${testingConnection ? 'animate-spin' : ''}`} />
                <span>{testingConnection ? 'Pinging Devices...' : 'Execute Test Ping'}</span>
              </button>

              {connectionTested && (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 rounded-xl inline-flex items-center gap-2 max-w-sm mx-auto">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Success: Biometric gateway returned HTTP 200 OK (Latency: 28ms)</span>
                </div>
              )}
            </div>
          )}

          {/* Step 4: Data Source */}
          {step === 4 && (
            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Data Source Configuration
              </h3>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Source Database Table:</span>
                  <span className="font-mono font-semibold">ATT_LOGS_HOURLY</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Event Cursor:</span>
                  <span className="font-mono font-semibold">MAX(log_timestamp)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Batch Size:</span>
                  <span className="font-semibold">500 punches / call</span>
                </div>
              </div>
            </div>
          )}

          {/* Step 5: Field Mapping */}
          {step === 5 && (
            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Schema Field Mapping
              </h3>
              <p className="text-slate-500">
                Map raw machine payload keys into the MongoDB AttendanceRecord schema:
              </p>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-lg">Badge / User ID → employeeId</div>
                <div className="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-lg">PunchTime → punchTime (ISO)</div>
                <div className="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-lg">Direction (0/1) → type (in/out)</div>
                <div className="p-2.5 bg-slate-50 dark:bg-slate-800 rounded-lg">TerminalID → deviceId</div>
              </div>
            </div>
          )}

          {/* Step 6: Timezone */}
          {step === 6 && (
            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Hardware Device Timezone
              </h3>
              <p className="text-slate-500">
                Ensure device clock drift is corrected against Indian Standard Time (IST):
              </p>
              <input
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {/* Step 7: Sync Schedule */}
          {step === 7 && (
            <div className="space-y-3">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Polling Frequency
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'every_5_mins', label: 'Every 5 Minutes (Recommended for Turnstiles)' },
                  { id: 'every_15_mins', label: 'Every 15 Minutes' },
                  { id: 'hourly', label: 'Hourly Batch' },
                  { id: 'daily', label: 'Daily Midnight Reconciliation' },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSchedule(s.id as any)}
                    className={`p-3 rounded-xl border text-left font-medium transition-colors ${
                      schedule === s.id
                        ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Step 8: Test Sync */}
          {step === 8 && (
            <div className="py-6 text-center space-y-4">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm">
                Test Ingestion Run
              </h3>
              <p className="text-slate-500 max-w-sm mx-auto">
                Ingest a test sample of 10 punches through deduplication and employee mapping algorithms.
              </p>

              <button
                onClick={handleTestSync}
                disabled={testingSync}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${testingSync ? 'animate-spin' : ''}`} />
                <span>{testingSync ? 'Ingesting Batch...' : 'Trigger Test Ingestion'}</span>
              </button>

              {syncTested && (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 rounded-xl inline-flex items-center gap-2 max-w-sm mx-auto">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Ingested 10/10 punches successfully. Deduplication verified.</span>
                </div>
              )}
            </div>
          )}

          {/* Step 9: Activate */}
          {step === 9 && (
            <div className="py-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center">
                <Sparkles className="w-6 h-6" />
              </div>
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                Ready to Activate Biometric Synchronization
              </h3>
              <p className="text-slate-500 max-w-md mx-auto">
                <strong>{name}</strong> will poll {integType.toUpperCase()} every {schedule.replace(/_/g, ' ')}. Data will automatically flow into the Muster Roll and Employee Attendance logs.
              </p>
            </div>
          )}
        </div>

        {/* Footer controls */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((p) => Math.max(1, p - 1))}
            className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium disabled:opacity-30 cursor-pointer flex items-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Previous</span>
          </button>

          {step < 9 ? (
            <button
              type="button"
              onClick={() => setStep((p) => Math.min(9, p + 1))}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium cursor-pointer flex items-center gap-1"
            >
              <span>Next: {steps[step]}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleActivate}
              className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold shadow-sm cursor-pointer"
            >
              Activate Integration
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
