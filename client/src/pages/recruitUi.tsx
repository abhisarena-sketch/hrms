import React from 'react';
import { api, ApiError } from '../api';
import { card, useAsync } from '../components/ui';

// Small pieces shared by the requisition, job and candidate screens.
export type Row = Record<string, any>;
export const go = (path: string) => { location.hash = `#/${path}`; };
export const L = (s?: string) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
export const JOB_STATUSES = ['approved', 'published', 'on_hold', 'closed'];
// Once a requisition is approved it becomes a job opening, and these are the names HR sees for it.
export const JOB_LABEL: Record<string, string> = { approved: 'Draft', published: 'Open', on_hold: 'On Hold', closed: 'Archived' };
const TONE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300', pending_approval: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300', approved: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300', published: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', on_hold: 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300',
  closed: 'bg-slate-100 text-slate-500 dark:bg-slate-700/50 dark:text-slate-400', pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
};
export const Chip: React.FC<{ s: string; label?: string; tone?: string }> = ({ s, label, tone }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${tone || TONE[s] || 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-200'}`}>{label ?? L(s)}</span>;
// A requisition's job-opening status as a chip: Draft / Open / On Hold / Archived
export const JobChip: React.FC<{ status: string }> = ({ status }) => <Chip s={status} label={JOB_LABEL[status] || L(status)} />;
export const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm font-medium break-words">{value || '—'}</div></div>;
export const useOptions = () => useAsync(() => api<Row>('/recruitment/options'), []);
export const Opts: React.FC<{ list?: { value: string; label: string }[]; blank?: string }> = ({ list = [], blank = 'Select…' }) => <><option value="">{blank}</option>{list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</>;

export const Tabs: React.FC<{ tabs: { key: string; label: string; count?: number }[]; value: string; onChange: (k: string) => void }> = ({ tabs, value, onChange }) => (
  <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">
    {tabs.map((t) => (
      <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} className={`px-3.5 py-2.5 -mb-px text-sm font-medium whitespace-nowrap border-b-2 cursor-pointer transition-colors ${value === t.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
        {t.label}{t.count != null && <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] ${value === t.key ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'}`}>{t.count}</span>}
      </button>))}
  </div>
);

export const Tile: React.FC<{ label: string; value: React.ReactNode; hint?: string; icon: React.ReactNode; tone: string }> = ({ label, value, hint, icon, tone }) => (
  <div className={`${card} p-4 flex items-center justify-between gap-3`}>
    <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-2xl font-semibold mt-0.5">{value}</div>{hint && <div className="text-xs text-slate-400 mt-0.5">{hint}</div>}</div>
    <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${tone}`}>{icon}</div>
  </div>
);

export const Bar: React.FC<{ done: number; total: number }> = ({ done, total }) => (
  <div className="h-1.5 w-24 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" aria-hidden><div className="h-full bg-brand-600 rounded-full" style={{ width: `${total ? Math.min(100, (done / total) * 100) : 0}%` }} /></div>
);
