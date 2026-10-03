import React, { useState } from 'react';
import { CURRENT_ORG } from '../../data/mockData';
import { hrmsService } from '../../services/hrmsService';
import { useTheme } from '../../context/ThemeContext';
import { Building, ShieldCheck, Save, RotateCcw, Sun, Moon, Palette } from 'lucide-react';

export const SettingsView: React.FC = () => {
  const { theme, setTheme } = useTheme();
  const [orgName, setOrgName] = useState(CURRENT_ORG.name);
  const [hq, setHq] = useState(CURRENT_ORG.headquarters);
  const [website, setWebsite] = useState(CURRENT_ORG.website);
  const [ipRestricted, setIpRestricted] = useState(true);
  const [saved, setSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const handleResetData = () => {
    if (window.confirm('Reset all attendance, regularizations, and leave balances to defaults?')) {
      hrmsService.resetToDefaults();
      window.location.reload();
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
            System & Organization Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Enterprise legal entity configuration, shift validation policies, and appearance preferences
          </p>
        </div>
      </div>

      {saved && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs rounded-xl">
          ✓ Organization and security preferences successfully updated.
        </div>
      )}

      {/* Appearance & Theme Preference */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-4">
        <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
          <Palette className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <h2 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
            Appearance & Interface Theme
          </h2>
        </div>

        <div className="flex flex-col sm:flex-row gap-4 pt-1">
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`flex-1 p-3.5 rounded-xl border text-left flex items-start gap-3 transition-all cursor-pointer ${
              theme === 'light'
                ? 'border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-950/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <div className="p-2 rounded-lg bg-amber-100 text-amber-600 shrink-0">
              <Sun className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 text-xs flex items-center gap-2">
                <span>Day Mode (Light)</span>
                {theme === 'light' && (
                  <span className="text-[10px] bg-indigo-600 text-white px-1.5 py-0.2 rounded font-medium">Active</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Clean, high-clarity enterprise aesthetic with white panels and slate borders.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`flex-1 p-3.5 rounded-xl border text-left flex items-start gap-3 transition-all cursor-pointer ${
              theme === 'dark'
                ? 'border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-950/20'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <div className="p-2 rounded-lg bg-slate-800 text-indigo-400 shrink-0">
              <Moon className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 text-xs flex items-center gap-2">
                <span>Night Mode (Dark)</span>
                {theme === 'dark' && (
                  <span className="text-[10px] bg-indigo-600 text-white px-1.5 py-0.2 rounded font-medium">Active</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Reduced eye-strain dark theme optimized for low-light environments.
              </p>
            </div>
          </button>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-5 text-xs">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <Building className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
              Organization Legal Master
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">Company Display Name</label>
              <input
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">Corporate Website</label>
              <input
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">Headquarters Campus</label>
            <input
              type="text"
              value={hq}
              onChange={(e) => setHq(e.target.value)}
              className="w-full p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2 text-[11px] text-slate-500">
            <div>CIN: <strong className="font-mono text-slate-800 dark:text-slate-200">{CURRENT_ORG.cin}</strong></div>
            <div>PAN: <strong className="font-mono text-slate-800 dark:text-slate-200">{CURRENT_ORG.pan}</strong></div>
            <div>GSTIN: <strong className="font-mono text-slate-800 dark:text-slate-200">{CURRENT_ORG.gstin}</strong></div>
          </div>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
              Attendance Security & IP Geofencing
            </h2>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <span className="font-semibold text-slate-800 dark:text-slate-200">Restrict Web Check-In to Corporate Office Subnets</span>
              <p className="text-[11px] text-slate-500">Requires employees to be connected to office Wi-Fi or biometric terminals</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={ipRestricted}
                onChange={(e) => setIpRestricted(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-hidden rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-indigo-600" />
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            onClick={handleResetData}
            className="px-4 py-2 border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Store</span>
          </button>

          <button
            type="submit"
            className="px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Preferences</span>
          </button>
        </div>
      </form>
    </div>
  );
};
