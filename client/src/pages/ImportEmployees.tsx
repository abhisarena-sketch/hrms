import React, { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api, ApiError, readFile } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, inputCls, PageHeader, useToast } from '../components/ui';
import { go } from '../components/Layout';

interface Row { row: number; status: 'ok' | 'error' | 'duplicate'; name: string; officialEmail: string; department?: string; designation?: string; location?: string; messages: string[] }
interface Summary { total: number; valid: number; errors: number; duplicates: number }
interface Preview { summary: Summary; ignoredColumns: string[]; rows: Row[] }
interface Result { created: { row: number; employeeId: string; name: string; officialEmail: string }[]; skipped: (Omit<Row, 'department' | 'designation' | 'location'>)[]; summary: Summary & { created: number; skipped: number } }

const Stat: React.FC<{ label: string; value: number; tone: string }> = ({ label, value, tone }) => (
  <div className={`${card} p-4`}><div className={`text-2xl font-semibold ${tone}`}>{value}</div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div></div>
);

const RowTable: React.FC<{ title: string; rows: Row[]; showWhy?: boolean }> = ({ title, rows, showWhy }) => !rows.length ? null : (
  <section className={`${card} overflow-hidden`}>
    <h2 className="px-4 py-3 text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800">{title} ({rows.length})</h2>
    <div className="overflow-x-auto max-h-96">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>{['Row', 'Name', 'Official Email', showWhy ? 'Problem' : 'Department / Designation / Location'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">
          {rows.map((r) => (
            <tr key={r.row} className="align-top">
              <td className="px-4 py-2 font-mono text-xs">{r.row}</td><td className="px-4 py-2 whitespace-nowrap">{r.name || '—'}</td><td className="px-4 py-2">{r.officialEmail || '—'}</td>
              <td className="px-4 py-2">{showWhy ? <ul className="list-disc pl-4 text-rose-700 dark:text-rose-300">{r.messages.map((m) => <li key={m}>{m}</li>)}</ul> : [r.department, r.designation, r.location].filter(Boolean).join(' · ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

export const ImportEmployees: React.FC = () => {
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [skipOk, setSkipOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = async (f?: File) => {
    setPreview(null); setResult(null); setError(''); setSkipOk(false); setFile(null);
    if (!f) return;
    try { setFile(await readFile(f)); } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file'); }
  };
  const validate = async () => {
    setBusy(true); setError('');
    try { setPreview(await api<Preview>('/employees/import/validate', 'POST', { file })); } catch (e) { setPreview(null); setError(e instanceof ApiError ? e.fields?.file || e.message : 'Validation failed'); } finally { setBusy(false); }
  };
  const doImport = async () => {
    setBusy(true); setError('');
    try {
      const r = await api<Result>('/employees/import', 'POST', { file, skipInvalid: skipOk });
      setResult(r); setPreview(null); toast(`${r.created.length} employee${r.created.length === 1 ? '' : 's'} imported`);
    } catch (e) { setError(e instanceof ApiError ? e.fields?.file || e.message : 'Import failed'); } finally { setBusy(false); }
  };

  const s = preview?.summary;
  const problems = s ? s.errors + s.duplicates : 0;
  return (
    <div className="space-y-5">
      <PageHeader title="Import Employees" subtitle="Upload an Excel or CSV file. It is checked first; nothing is created until you confirm." actions={<>
        <a className={btnGhost} href="/api/employees/import/template" download><Download className="w-4 h-4" />Template</a>
        <button className={btnGhost} onClick={() => go('employees')}>Back to employees</button>
      </>} />
      <section className={`${card} p-5 space-y-3`}>
        <p className="text-sm text-slate-600 dark:text-slate-300">Required columns: Employee Name, Official Email, Date of Joining. Optional: Personal Email, Mobile, Department, Designation, Location, Business Unit, Employee Type, Manager, HR Manager (Employee ID or official email), Employment Status. Employee IDs are generated automatically. Aadhaar and PAN cannot be imported.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input type="file" aria-label="Import file" accept=".csv,.xlsx" className={`${inputCls} max-w-md`} onChange={(e) => pick(e.target.files?.[0])} />
          <button className={btnPrimary} disabled={!file || busy} onClick={validate}><Upload className="w-4 h-4" />{busy && !preview ? 'Checking…' : 'Check file'}</button>
        </div>
        {error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
      </section>

      {preview && s && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Rows in file" value={s.total} tone="text-slate-900 dark:text-white" /><Stat label="Will be created" value={s.valid} tone="text-emerald-600" />
          <Stat label="Rows with errors" value={s.errors} tone={s.errors ? 'text-rose-600' : 'text-slate-400'} /><Stat label="Duplicates" value={s.duplicates} tone={s.duplicates ? 'text-amber-600' : 'text-slate-400'} />
        </div>
        {!!preview.ignoredColumns.length && <p className="text-xs text-slate-500">Ignored columns: {preview.ignoredColumns.join(', ')}</p>}
        <RowTable title="Errors" rows={preview.rows.filter((r) => r.status === 'error')} showWhy />
        <RowTable title="Duplicates" rows={preview.rows.filter((r) => r.status === 'duplicate')} showWhy />
        <RowTable title="Will be created" rows={preview.rows.filter((r) => r.status === 'ok')} />
        <div className={`${card} p-4 flex flex-wrap items-center justify-between gap-3`}>
          {problems > 0 && s.valid > 0 && <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={skipOk} onChange={(e) => setSkipOk(e.target.checked)} />Skip the {problems} problem row{problems === 1 ? '' : 's'} and import the {s.valid} valid one{s.valid === 1 ? '' : 's'}</label>}
          {s.valid === 0 && <span className="text-sm text-slate-600 dark:text-slate-300">Nothing can be imported from this file. Fix the rows above and check it again.</span>}
          {problems === 0 && s.valid > 0 && <span className="text-sm text-slate-600 dark:text-slate-300">All {s.valid} rows are valid.</span>}
          <button className={btnPrimary} disabled={busy || s.valid === 0 || (problems > 0 && !skipOk)} onClick={doImport}>{busy ? 'Importing…' : `Import ${s.valid} employee${s.valid === 1 ? '' : 's'}`}</button>
        </div>
      </>)}

      {result && (<>
        <div className="grid grid-cols-2 gap-3 max-w-md"><Stat label="Created" value={result.created.length} tone="text-emerald-600" /><Stat label="Skipped" value={result.skipped.length} tone={result.skipped.length ? 'text-rose-600' : 'text-slate-400'} /></div>
        {result.created.length ? (
          <section className={`${card} overflow-hidden`}>
            <h2 className="px-4 py-3 text-sm font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800">Created</h2>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-72 overflow-y-auto">
              {result.created.map((c) => <li key={c.employeeId} className="px-4 py-2 flex gap-3"><span className="font-mono text-xs w-24">{c.employeeId}</span><a className="text-indigo-600 dark:text-indigo-400 hover:underline" href={`#/employees/${c.employeeId}`}>{c.name}</a><span className="text-slate-500">{c.officialEmail}</span></li>)}
            </ul>
          </section>
        ) : <EmptyState title="No employees were created" />}
        <RowTable title="Skipped rows" rows={result.skipped as Row[]} showWhy />
        <button className={btnPrimary} onClick={() => go('employees')}>Go to employees</button>
      </>)}
    </div>
  );
};
