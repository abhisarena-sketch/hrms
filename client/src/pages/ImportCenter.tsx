import React, { useState } from 'react';
import { ArrowLeft, Download, Upload } from 'lucide-react';
import { api, ApiError, download, fmtDateTime, readFile } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, inputCls, PageHeader, Spinner, useAsync, useToast } from '../components/ui';

type Row = Record<string, any>;
interface Check { row: number; status: 'ok' | 'error' | 'duplicate'; who: string; detail: string; messages: string[] }
interface Preview { summary: { total: number; valid: number; errors: number; duplicates: number }; ignoredColumns: string[]; rows: Check[] }
interface Result { created: { row: number; who: string; detail: string }[]; skipped: Check[]; summary: Preview['summary'] & { created: number; skipped: number } }

const Stat: React.FC<{ label: string; value: number; tone: string }> = ({ label, value, tone }) => (
  <div className={`${card} p-4`}><div className={`text-2xl font-semibold ${tone}`}>{value}</div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div></div>
);

const Rows: React.FC<{ title: string; rows: Check[]; why?: boolean }> = ({ title, rows, why }) => !rows.length ? null : (
  <section className={`${card} overflow-hidden`}>
    <h2 className="px-4 py-3 text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800">{title} ({rows.length})</h2>
    <div className="overflow-x-auto max-h-96">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>{['Row', 'Record', why ? 'Problem' : 'Details'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
          {rows.map((r) => (
            <tr key={r.row} className="align-top">
              <td className="px-4 py-2 font-mono text-xs">{r.row}</td><td className="px-4 py-2 whitespace-nowrap">{r.who || '—'}</td>
              <td className="px-4 py-2">{why ? <ul className="list-disc pl-4 text-rose-700 dark:text-rose-300">{r.messages.map((m) => <li key={m}>{m}</li>)}</ul> : r.detail || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

// One import, start to finish: template, file, check (nothing written), confirm.
const Wizard: React.FC<{ type: Row; onBack: () => void; onDone: () => void }> = ({ type, onBack, onDone }) => {
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [skipOk, setSkipOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError ? e.fields?.file || e.message : fallback);

  const pick = async (f?: File) => {
    setPreview(null); setResult(null); setError(''); setSkipOk(false); setFile(null);
    if (f) try { setFile(await readFile(f)); } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file'); }
  };
  const check = async () => {
    setBusy(true); setError('');
    try { setPreview(await api<Preview>(`/import-center/${type.key}/validate`, 'POST', { file })); } catch (e) { setPreview(null); fail(e, 'Checking failed'); } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true); setError('');
    try { const r = await api<Result>(`/import-center/${type.key}`, 'POST', { file, skipInvalid: skipOk }); setResult(r); setPreview(null); onDone(); toast(`${r.created.length} row${r.created.length === 1 ? '' : 's'} imported`); } catch (e) { fail(e, 'Import failed'); } finally { setBusy(false); }
  };
  const getTemplate = (fmt: 'csv' | 'xlsx') => download(`/import-center/${type.key}/template?format=${fmt}`, `${type.key}-template.${fmt}`).catch((e) => toast(e instanceof Error ? e.message : 'Download failed', 'error'));

  const s = preview?.summary, problems = s ? s.errors + s.duplicates : 0;
  return (
    <div className="space-y-5">
      <button className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer" onClick={onBack}><ArrowLeft className="w-4 h-4" />Import Center</button>
      <PageHeader title={`Import ${type.label}`} subtitle="Upload an Excel or CSV file. It is checked first; nothing changes until you confirm." actions={<><button className={btnGhost} onClick={() => getTemplate('xlsx')}><Download className="w-4 h-4" />Excel template</button><button className={btnGhost} onClick={() => getTemplate('csv')}><Download className="w-4 h-4" />CSV template</button></>} />
      <section className={`${card} p-5 space-y-3`}>
        <p className="text-sm text-slate-600 dark:text-slate-300">{type.hint}</p>
        <p className="text-xs text-slate-500">Columns: {type.columns.map((c: Row) => `${c.label}${c.required ? '*' : ''}`).join(', ')}{type.extraColumns ? ', plus one column per CTC component code' : ''}. First row is the header.</p>
        {type.destructive && <p className="text-sm text-rose-700 dark:text-rose-300" role="note">This import deletes data and cannot be undone.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <input type="file" aria-label="Import file" accept=".csv,.xlsx" className={`${inputCls} max-w-md`} onChange={(e) => pick(e.target.files?.[0])} />
          <button className={btnPrimary} disabled={!file || busy} onClick={check}><Upload className="w-4 h-4" />{busy && !preview ? 'Checking…' : 'Check file'}</button>
        </div>
        {error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
      </section>

      {preview && s && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Rows in file" value={s.total} tone="text-slate-900 dark:text-white" /><Stat label="Ready to import" value={s.valid} tone="text-emerald-600" />
          <Stat label="Rows with errors" value={s.errors} tone={s.errors ? 'text-rose-600' : 'text-slate-400'} /><Stat label="Duplicates / unchanged" value={s.duplicates} tone={s.duplicates ? 'text-amber-600' : 'text-slate-400'} />
        </div>
        {!!preview.ignoredColumns.length && <p className="text-xs text-slate-500">Ignored columns: {preview.ignoredColumns.join(', ')}</p>}
        <Rows title="Errors" rows={preview.rows.filter((r) => r.status === 'error')} why />
        <Rows title="Duplicates / unchanged" rows={preview.rows.filter((r) => r.status === 'duplicate')} why />
        <Rows title="Ready to import" rows={preview.rows.filter((r) => r.status === 'ok')} />
        <div className={`${card} p-4 flex flex-wrap items-center justify-between gap-3`}>
          {problems > 0 && s.valid > 0 && <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={skipOk} onChange={(e) => setSkipOk(e.target.checked)} />Skip the {problems} problem row{problems === 1 ? '' : 's'} and import the {s.valid} valid one{s.valid === 1 ? '' : 's'}</label>}
          {s.valid === 0 && <span className="text-sm text-slate-600 dark:text-slate-300">Nothing can be imported from this file. Fix the rows above and check it again.</span>}
          {problems === 0 && s.valid > 0 && <span className="text-sm text-slate-600 dark:text-slate-300">All {s.valid} rows are valid.</span>}
          <button className={type.destructive ? 'inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium disabled:opacity-60 cursor-pointer' : btnPrimary} disabled={busy || s.valid === 0 || (problems > 0 && !skipOk)} onClick={run}>{busy ? 'Importing…' : `${type.destructive ? 'Delete for' : 'Import'} ${s.valid} row${s.valid === 1 ? '' : 's'}`}</button>
        </div>
      </>)}

      {result && (<>
        <div className="grid grid-cols-2 gap-3 max-w-md"><Stat label="Imported" value={result.created.length} tone="text-emerald-600" /><Stat label="Skipped" value={result.skipped.length} tone={result.skipped.length ? 'text-rose-600' : 'text-slate-400'} /></div>
        {result.created.length ? <Rows title="Imported" rows={result.created.map((c) => ({ ...c, status: 'ok' as const, messages: [] }))} /> : <EmptyState title="Nothing was imported" />}
        <Rows title="Skipped rows" rows={result.skipped} why />
        <button className={btnPrimary} onClick={onBack}>Back to Import Center</button>
      </>)}
    </div>
  );
};

export const ImportCenterPage: React.FC = () => {
  const list = useAsync(() => api<{ types: Row[]; history: Row[] }>('/import-center'), []);
  const [open, setOpen] = useState<Row | null>(null);
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (list.loading && !list.data) return <Spinner />;
  const { types, history } = list.data!;
  if (open) return <Wizard type={open} onBack={() => setOpen(null)} onDone={list.reload} />;
  const groups = [...new Set(types.map((t) => t.group))];
  return (
    <div className="space-y-6">
      <PageHeader title="Import Center" subtitle="Bring data in from Excel or CSV: every file is checked before anything is changed" />
      {groups.map((g) => (
        <section key={g} className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {types.filter((t) => t.group === g).map((t) => {
              const body = <><span className="block text-sm font-medium text-slate-900 dark:text-white">{t.label}{t.destructive && <span className="ml-2 text-xs font-normal text-rose-600">deletes data</span>}</span><span className="block text-xs text-slate-500 mt-1 line-clamp-3">{t.hint}</span></>;
              const cls = `${card} p-4 text-left hover:border-brand-500 transition-colors cursor-pointer w-full`;
              const tpl = (fmt: 'csv' | 'xlsx') => t.href ? `/employees/import/template` : `/import-center/${t.key}/template?format=${fmt}`;
              const dl = (fmt: 'csv' | 'xlsx') => <button key={fmt} className="text-xs text-brand-600 dark:text-brand-400 hover:underline cursor-pointer" onClick={() => download(tpl(fmt), `${t.key}-template.${fmt}`).catch(() => undefined)}>{fmt === 'xlsx' ? 'Excel template' : 'CSV template'}</button>;
              return <div key={t.key} className="flex flex-col gap-1.5">{t.href ? <a href={t.href} className={cls}>{body}</a> : <button className={cls} onClick={() => setOpen(t)}>{body}</button>}<div className="flex gap-3 px-1"><Download className="w-3.5 h-3.5 text-slate-400 mt-0.5" aria-hidden />{t.href ? dl('csv') : <>{dl('xlsx')}{dl('csv')}</>}</div></div>;
            })}
          </div>
        </section>
      ))}
      <section className={`${card} overflow-hidden`}>
        <h2 className="px-4 py-3 text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800">Recent imports</h2>
        {!history.length ? <p className="p-4 text-sm text-slate-500">No imports yet.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 text-left"><tr>{['When', 'Import', 'File', 'Imported', 'Skipped', 'By'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{history.map((h) => (
              <tr key={h.id}><td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(h.at)}</td><td className="px-4 py-2">{h.label}</td><td className="px-4 py-2">{h.fileName || '—'}</td><td className="px-4 py-2">{h.created}</td><td className="px-4 py-2">{h.skipped}</td><td className="px-4 py-2">{h.by}</td></tr>))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
};
