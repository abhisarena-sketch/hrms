import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock, Inbox, Loader2, Search, X, XCircle } from 'lucide-react';
import { ApiError, STATUS_LABEL } from '../api';

// ---------- styles ----------
export const inputCls = 'w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-brand-500 focus:border-brand-500 disabled:opacity-60 disabled:cursor-not-allowed';
export const btnPrimary = 'inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-sm font-medium shadow-sm transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer';
export const btnGhost = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer';
export const btnDanger = 'inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer';
export const card = 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm';

// ---------- toasts ----------
type ToastKind = 'success' | 'error';
const ToastCtx = createContext<(msg: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

// ---------- confirm dialog ----------
interface ConfirmOpts { title: string; message: string; confirmLabel?: string; danger?: boolean }
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export const UiProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: ToastKind }[]>([]);
  const [dlg, setDlg] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const toast = useCallback((msg: string, kind: ToastKind = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setDlg({ ...o, resolve })), []);
  const close = (v: boolean) => { dlg?.resolve(v); setDlg(null); };

  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <div className="fixed bottom-4 right-4 z-[100] space-y-2 w-80 max-w-[calc(100vw-2rem)]" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`flex items-start gap-2 px-3 py-2.5 rounded-lg shadow-lg border text-sm ${t.kind === 'success' ? 'bg-emerald-50 dark:bg-emerald-950 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200' : 'bg-rose-50 dark:bg-rose-950 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'}`}>
              {t.kind === 'success' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
              <span>{t.msg}</span>
            </div>
          ))}
        </div>
        {dlg && (
          <Modal title={dlg.title} onClose={() => close(false)} size="sm">
            <p className="text-sm text-slate-600 dark:text-slate-300">{dlg.message}</p>
            <div className="flex justify-end gap-2 mt-5">
              <button className={btnGhost} onClick={() => close(false)}>Cancel</button>
              <button className={dlg.danger ? btnDanger : btnPrimary} onClick={() => close(true)}>{dlg.confirmLabel || 'Confirm'}</button>
            </div>
          </Modal>
        )}
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
};

// ---------- building blocks ----------
export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; size?: 'sm' | 'md' | 'lg' }> = ({ title, onClose, children, size = 'md' }) => {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const w = { sm: 'max-w-sm', md: 'max-w-xl', lg: 'max-w-3xl' }[size];
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-900/50" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`${card} w-full ${w} max-h-[90vh] overflow-y-auto p-5 shadow-xl`}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const Spinner: React.FC<{ label?: string }> = ({ label = 'Loading…' }) => (
  <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500 dark:text-slate-400" role="status"><Loader2 className="w-4 h-4 animate-spin" />{label}</div>
);

export const ErrorState: React.FC<{ error: Error | string; onRetry?: () => void }> = ({ error, onRetry }) => (
  <div className="flex flex-col items-center gap-3 py-14 text-center" role="alert">
    <AlertTriangle className="w-8 h-8 text-rose-500" />
    <p className="text-sm text-slate-600 dark:text-slate-300">{typeof error === 'string' ? error : error.message}</p>
    {onRetry && <button className={btnGhost} onClick={onRetry}>Try again</button>}
  </div>
);

export const EmptyState: React.FC<{ title: string; hint?: string; action?: React.ReactNode }> = ({ title, hint, action }) => (
  <div className="flex flex-col items-center gap-2 py-14 text-center">
    <Inbox className="w-8 h-8 text-slate-300 dark:text-slate-600" />
    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{title}</p>
    {hint && <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    {action}
  </div>
);

export const ComingSoon: React.FC<{ title: string; note?: string; compact?: boolean }> = ({ title, note, compact }) => (
  <div className={`${compact ? '' : card + ' '}flex flex-col items-center gap-2 ${compact ? 'py-6' : 'py-16'} text-center`}>
    <Clock className="w-7 h-7 text-slate-300 dark:text-slate-600" />
    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">{note || 'Coming Soon — this module is planned for a later phase.'}</p>
  </div>
);

export const PageHeader: React.FC<{ title: string; subtitle?: string; actions?: React.ReactNode; icon?: React.ReactNode; plain?: boolean }> = ({ title, subtitle, actions, icon, plain }) => icon || plain ? (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <div className="flex items-center gap-4">
      {icon && <span className="w-14 h-14 rounded-2xl bg-brand-100 dark:bg-brand-500/20 text-brand-600 dark:text-brand-300 flex items-center justify-center shrink-0">{icon}</span>}
      <div>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">{subtitle}</p>}
      </div>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
) : (
  <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-gradient-to-br from-brand-50 via-white to-brand-100/60 dark:from-brand-500/10 dark:via-slate-900 dark:to-brand-500/5 border border-brand-100 dark:border-slate-800 p-5 sm:p-6">
    <div>
      <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">{title}</h1>
      {subtitle && <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const Pagination: React.FC<{ page: number; pages: number; total: number; onPage: (p: number) => void }> = ({ page, pages, total, onPage }) => (
  <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-sm text-slate-500 dark:text-slate-400">
    <span>{total} result{total === 1 ? '' : 's'}</span>
    <div className="flex items-center gap-2">
      <button className={btnGhost} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
      <span>Page {page} of {pages}</span>
      <button className={btnGhost} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
    </div>
  </div>
);

export const Field: React.FC<{ label: string; error?: string; hint?: string; required?: boolean; children: React.ReactNode; className?: string; group?: boolean }> = ({ label, error, hint, required, children, className, group }) => {
  const Wrap = group ? 'div' : 'label'; // groups of checkboxes carry their own labels
  return (
  <Wrap className={`block ${className || ''}`}>
    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">{label}{required && <span className="text-rose-500"> *</span>}</span>
    {children}
    {hint && !error && <span className="block text-xs text-slate-400 mt-1">{hint}</span>}
    {error && <span className="block text-xs text-rose-600 dark:text-rose-400 mt-1" role="alert">{error}</span>}
  </Wrap>
  );
};

const BADGE: Record<string, string> = {
  active: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  probation: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  notice_period: 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300',
  on_hold: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  resigned: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
  terminated: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300',
  inactive: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
};
export const StatusBadge: React.FC<{ status: string }> = ({ status }) => (
  <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${BADGE[status] || BADGE.inactive}`}>{STATUS_LABEL[status] || status}</span>
);

export const Avatar: React.FC<{ name: string; src?: string; size?: number }> = ({ name, src, size = 32 }) => {
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
  return src
    ? <img src={src} alt={name} style={{ width: size, height: size }} className="rounded-full object-cover shrink-0" />
    : <span style={{ width: size, height: size, fontSize: size * 0.38 }} className="rounded-full bg-brand-100 dark:bg-brand-500/20 text-brand-700 dark:text-brand-300 font-semibold flex items-center justify-center shrink-0">{initials}</span>;
};

// ---------- data loading ----------
export function useAsync<T>(fn: () => Promise<T>, deps: React.DependencyList) {
  const [state, set] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  const run = useCallback(() => {
    const id = ++seq.current;
    set((s) => ({ ...s, loading: true, error: undefined }));
    fn().then((data) => id === seq.current && set({ data, loading: false }), (error) => id === seq.current && set({ error, loading: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  return { ...state, reload: run };
}

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');

// ---------- list helpers ----------
export const Th: React.FC<{ cols: string[] }> = ({ cols }) => (
  <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>{cols.map((c) => <th key={c} className="px-4 py-2.5 font-medium whitespace-nowrap">{c}</th>)}</tr></thead>
);
export const Pill: React.FC<{ on: boolean; yes: string; no: string }> = ({ on, yes, no }) => (
  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${on ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300'}`}>{on ? yes : no}</span>
);
export const useDebounced = (v: string) => { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), 300); return () => clearTimeout(t); }, [v]); return d; };
export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void; label: string }> = ({ value, onChange, label }) => (
  <div className="relative w-full sm:w-72"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input className={`${inputCls} pl-9`} placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} /></div>
);
export const FilterSelect: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }> = ({ label, value, onChange, options }) => (
  <select aria-label={label} className={inputCls} style={{ width: 'auto' }} value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">{label}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);
export const STATUS_OPTS = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }];
export const RowActions: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="flex items-center justify-end gap-1">{children}</div>;
export const IconBtn: React.FC<{ label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }> = ({ label, onClick, danger, children }) => (
  <button type="button" title={label} aria-label={label} onClick={onClick} className={`p-1.5 text-slate-500 cursor-pointer ${danger ? 'hover:text-rose-600' : 'hover:text-brand-600'}`}>{children}</button>
);
