import React from 'react';
import { HOLIDAYS_2026 } from '../../data/mockData';
import { CalendarCheck, MapPin, Sparkles } from 'lucide-react';

export const HolidayCalendarView: React.FC = () => {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <CalendarCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              Official Indian Holiday Calendar (2026)
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Statutory national holidays and state-specific restricted festivals for all Indian offices
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {HOLIDAYS_2026.map((h) => (
          <div
            key={h._id}
            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                  {h.date}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                  h.type === 'mandatory' ? 'bg-emerald-50 text-emerald-600 border border-emerald-200' : 'bg-amber-50 text-amber-600'
                }`}>
                  {h.type}
                </span>
              </div>
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                {h.name}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{h.dayOfWeek}</p>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 text-xs text-slate-400">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              <span>Locations: <strong>{h.locations.join(', ')}</strong></span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
