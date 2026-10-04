// Attendance → Integrations, Integration Logs, Employee Mapping, Unmapped Records and Import Attendance (HR/Admin).
// Saved credentials never come back from the server: password / token / key boxes are write-only and show "Saved" instead.
import React, { useEffect, useMemo, useState } from 'react';
import { Link2, Pencil, PlugZap, Plus, Power, RefreshCw, ScrollText, Trash2, Upload, UploadCloud } from 'lucide-react';
import { api, ApiError, fmtDateTime, qs, readFile } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pagination, RowActions, SearchBox, Spinner, Th, useAsync, useConfirm, useDebounced, useToast } from '../components/ui';
import { failMsg } from './Rules';
import { Row } from './Shifts';

const TYPE_LABEL: Record<string, string> = { api: 'API', sql: 'SQL Database', sftp: 'SFTP' };
const HEALTH: Record<string, [string, string]> = {
  connected: ['Connected', 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'],
  disconnected: ['Disconnected', 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'],
  auth_failed: ['Authentication Failed', 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'],
  sync_failed: ['Sync Failed', 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'],
  never_synced: ['Not synced yet', 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300'],
};
const SYNC_STATUS: Record<string, [string, string]> = {
  success: ['Success', HEALTH.connected[1]], partial: ['Partial', HEALTH.auth_failed[1]], failed: ['Failed', HEALTH.disconnected[1]], running: ['Running', 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'],
};
const Badge: React.FC<{ map: Record<string, [string, string]>; value: string }> = ({ map, value }) => {
  const [label, cls] = map[value] || [value, HEALTH.never_synced[1]];
  return <span className={`px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${cls}`}>{label}</span>;
};
const when = (d?: string) => (d ? fmtDateTime(d) : '—');
const today = () => new Date().toISOString().slice(0, 10);
const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-xs text-slate-500 dark:text-slate-400">{children}</p>;
const Result: React.FC<{ ok: boolean; warn?: boolean; children: React.ReactNode }> = ({ ok, warn, children }) => (
  <div role="status" className={`text-sm rounded-lg px-3 py-2 ${ok ? (warn ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200') : 'bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-200'}`}>{children}</div>
);

// ======================================================================
// Integrations list
// ======================================================================
const emptyForm = (type: string): Row => ({ name: '', type, vendor: 'generic', employeeMatch: 'both', scheduleMinutes: 0, url: '', authType: 'api_key', apiKeyHeader: 'X-API-Key', dataPath: '', fromParam: '', toParam: '',
  dialect: 'postgres', host: '', port: '', database: '', table: '', ssl: false, trustServerCertificate: false, incrementalBy: 'date', remoteFolder: '/', fileFormat: 'csv', filePattern: '*.csv', hasHeader: true, delimiter: 'auto', hostFingerprint: '',
  fields: { employeeId: '', date: '', time: '', type: '', recordId: '' }, credentials: { username: '', password: '', apiKey: '', privateKey: '', passphrase: '' } });

const FIELD_LABELS = (type: string): [string, string][] => {
  const w = type === 'api' ? 'Field' : 'Column';
  return [['employeeId', `Employee ID ${w}`], ['date', `Punch Date ${w}`], ['time', `Punch Time ${w}`], ['type', `Punch Type ${w}`], ['recordId', `Record ID ${w} (optional)`]];
};

const IntegrationForm: React.FC<{ id?: string; type?: string; onClose: () => void; onDone: () => void }> = ({ id, type: newType, onClose, onDone }) => {
  const toast = useToast();
  const [f, setF] = useState<Row | null>(id ? null : emptyForm(newType || 'api'));
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [adapters, setAdapters] = useState<Row[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<Row | null>(null);
  const [loadErr, setLoadErr] = useState('');

  useEffect(() => { api<Row>('/attendance/integration-adapters').then((r) => setAdapters(r.adapters)).catch(() => {}); }, []);
  useEffect(() => {
    if (!id) return;
    api<Row>(`/attendance/integrations/${id}`).then((d) => {
      setFlags(d.credentials);
      setF({ ...emptyForm(d.type), ...d.config, name: d.name, type: d.type, vendor: d.vendor, employeeMatch: d.employeeMatch, scheduleMinutes: d.scheduleMinutes, port: d.config.port ?? '', fields: { ...emptyForm(d.type).fields, ...d.config.fields } });
    }).catch((e) => setLoadErr(failMsg(e)));
  }, [id]);

  if (loadErr) return <Modal title="Edit integration" onClose={onClose}><ErrorState error={loadErr} /></Modal>;
  if (!f) return <Modal title="Edit integration" onClose={onClose}><Spinner /></Modal>;
  const type = f.type as string;
  const set = (k: string, v: unknown) => { setF((x) => ({ ...x!, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); setResult(null); };
  const setIn = (group: 'fields' | 'credentials', k: string, v: string) => { setF((x) => ({ ...x!, [group]: { ...x![group], [k]: v } })); setErrors((e) => ({ ...e, [k]: '' })); setResult(null); };
  const preset = adapters.find((a) => a.id === f.vendor)?.defaults?.[type]?.fields || {};
  const secret = (k: string, label: string, multiline = false) => (
    <Field label={label} error={errors[k]} hint={flags[k] ? 'Saved. Leave blank to keep it.' : undefined}>
      {multiline
        ? <textarea className={inputCls} rows={3} autoComplete="off" spellCheck={false} placeholder={flags[k] ? '••••••••  (saved)' : '-----BEGIN OPENSSH PRIVATE KEY-----'} value={f.credentials[k]} onChange={(e) => setIn('credentials', k, e.target.value)} />
        : <input className={inputCls} type="password" autoComplete="new-password" placeholder={flags[k] ? '••••••••  (saved)' : ''} value={f.credentials[k]} onChange={(e) => setIn('credentials', k, e.target.value)} />}
    </Field>
  );
  const text = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, required = false) => (
    <Field label={label} error={errors[k]} required={required}><input className={inputCls} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} {...props} /></Field>
  );
  const payload = () => {
    const creds = Object.fromEntries(Object.entries(f.credentials as Record<string, string>).filter(([, v]) => v));
    return { ...f, port: f.port === '' ? undefined : Number(f.port), scheduleMinutes: Number(f.scheduleMinutes), credentials: creds, ...(id ? { id } : {}) };
  };
  const fail = (x: unknown) => { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); };
  const test = async () => {
    setTesting(true); setErrors({}); setResult(null);
    try { setResult(await api<Row>('/attendance/integrations/test', 'POST', payload())); } catch (x) { fail(x); } finally { setTesting(false); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api(id ? `/attendance/integrations/${id}` : '/attendance/integrations', id ? 'PUT' : 'POST', payload()); toast(id ? 'Integration updated' : 'Integration added'); onDone(); }
    catch (x) { fail(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${id ? 'Edit' : 'Add'} ${TYPE_LABEL[type]} integration`} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid sm:grid-cols-2 gap-3">
          {text('name', 'Integration Name', { maxLength: 80 }, true)}
          <Field label="Integration Type"><input className={inputCls} disabled value={TYPE_LABEL[type]} /></Field>
          <Field label="Machine / vendor preset" hint="Presets only fill in default names; everything stays editable.">
            <select className={inputCls} value={f.vendor} onChange={(e) => set('vendor', e.target.value)}>{(adapters.length ? adapters : [{ id: 'generic', label: 'Generic' }]).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
          </Field>
          <Field label="Match employees by" hint="Employee mapping is checked first, then the HRMS Employee ID. Email is never needed.">
            <select className={inputCls} value={f.employeeMatch} onChange={(e) => set('employeeMatch', e.target.value)}><option value="both">Mapping, then Employee ID</option><option value="mapping">Employee Mapping only</option><option value="employeeId">Employee ID only</option></select>
          </Field>
        </div>

        <fieldset className="space-y-3"><legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">Connection</legend>
          {type === 'api' && (<div className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">{text('url', 'API URL', { placeholder: 'https://machines.example.com/api/punches', maxLength: 500 }, true)}</div>
            <Field label="Authentication Type" error={errors.authType}><select className={inputCls} value={f.authType} onChange={(e) => set('authType', e.target.value)}><option value="none">None</option><option value="api_key">API Key (header)</option><option value="bearer">Bearer Token</option><option value="basic">Username &amp; Password</option></select></Field>
            {f.authType === 'api_key' && text('apiKeyHeader', 'API key header name', { maxLength: 60 })}
            {(f.authType === 'api_key' || f.authType === 'bearer') && secret('apiKey', f.authType === 'bearer' ? 'Token' : 'API Key')}
            {f.authType === 'basic' && <>{secret('username', 'Username')}{secret('password', 'Password')}</>}
            {text('dataPath', 'Records located at (optional)', { placeholder: 'data.records', maxLength: 100 })}
            {text('fromParam', 'Start-date query parameter (optional)', { placeholder: 'from', maxLength: 60 })}
            {text('toParam', 'End-date query parameter (optional)', { placeholder: 'to', maxLength: 60 })}
            <div className="sm:col-span-2"><Note>With a start-date parameter, each sync only asks for new records. Without one, the whole response is read and records already imported are skipped.</Note></div>
          </div>)}
          {type === 'sql' && (<div className="grid sm:grid-cols-2 gap-3">
            <Field label="Database" error={errors.dialect}><select className={inputCls} value={f.dialect} onChange={(e) => set('dialect', e.target.value)}><option value="mysql">MySQL</option><option value="mssql">SQL Server</option><option value="postgres">PostgreSQL</option></select></Field>
            {text('host', 'Host', { placeholder: 'db.example.com', maxLength: 253 }, true)}
            {text('port', 'Port', { type: 'number', placeholder: { mysql: '3306', mssql: '1433', postgres: '5432' }[f.dialect as string] })}
            {text('database', 'Database', { maxLength: 128 }, true)}
            {secret('username', 'Username')}{secret('password', 'Password')}
            {text('table', 'Table / View', { placeholder: 'att_logs', maxLength: 128 }, true)}
            <Field label="Read new records by"><select className={inputCls} value={f.incrementalBy} onChange={(e) => set('incrementalBy', e.target.value)}><option value="date">Punch date (recommended)</option><option value="id">Record ID (numeric, always increasing)</option></select></Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={f.ssl} onChange={(e) => set('ssl', e.target.checked)} />Use SSL / TLS</label>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={f.trustServerCertificate} onChange={(e) => set('trustServerCertificate', e.target.checked)} />Trust the server certificate</label>
            {errors.connection && <div className="sm:col-span-2"><Result ok={false}>{errors.connection}</Result></div>}
          </div>)}
          {type === 'sftp' && (<div className="grid sm:grid-cols-2 gap-3">
            {text('host', 'Host', { placeholder: 'sftp.example.com', maxLength: 253 }, true)}
            {text('port', 'Port', { type: 'number', placeholder: '22' })}
            {secret('username', 'Username')}{secret('password', 'Password')}
            <div className="sm:col-span-2">{secret('privateKey', 'SSH Key (optional, instead of a password)', true)}</div>
            {secret('passphrase', 'SSH Key Passphrase (optional)')}
            {text('hostFingerprint', 'Server fingerprint (optional)', { placeholder: 'SHA256 fingerprint', maxLength: 200 })}
            {text('remoteFolder', 'Remote Folder', { placeholder: '/incoming' })}
            <Field label="File Format" error={errors.fileFormat}><select className={inputCls} value={f.fileFormat} onChange={(e) => set('fileFormat', e.target.value)}><option value="csv">CSV</option><option value="excel">Excel (.xlsx)</option><option value="txt">TXT</option></select></Field>
            {text('filePattern', 'File Name Pattern', { placeholder: 'attendance_*.csv' })}
            {f.fileFormat !== 'excel' && <Field label="Delimiter"><select className={inputCls} value={f.delimiter} onChange={(e) => set('delimiter', e.target.value)}><option value="auto">Detect automatically</option><option value=",">Comma</option><option value="tab">Tab</option><option value="|">Pipe</option><option value=";">Semicolon</option></select></Field>}
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={f.hasHeader} onChange={(e) => set('hasHeader', e.target.checked)} />First row is a header</label>
            <div className="sm:col-span-2"><Note>Each file is read once. Without a header row, refer to columns by number (1, 2, 3…).</Note></div>
          </div>)}
        </fieldset>

        <fieldset className="space-y-3"><legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">Field mapping</legend>
          <div className="grid sm:grid-cols-2 gap-3">
            {FIELD_LABELS(type).map(([k, label]) => (
              <Field key={k} label={label} error={errors[k]} required={k === 'employeeId' || k === 'date'}><input className={inputCls} maxLength={100} placeholder={preset[k] || ''} value={f.fields[k]} onChange={(e) => setIn('fields', k, e.target.value)} /></Field>
            ))}
          </div>
          <Note>If the date {type === 'api' ? 'field' : 'column'} already includes the time, leave the time {type === 'api' ? 'field' : 'column'} empty. Without a punch type, punches alternate in / out through the day.</Note>
        </fieldset>

        <Field label="Automatic sync" error={errors.scheduleMinutes}>
          <select className={inputCls} value={f.scheduleMinutes} onChange={(e) => set('scheduleMinutes', e.target.value)}>
            <option value={0}>Off (sync manually)</option>{[5, 15, 30, 60, 180, 360, 720, 1440].map((m) => <option key={m} value={m}>Every {m >= 60 ? `${m / 60} hour${m > 60 ? 's' : ''}` : `${m} minutes`}</option>)}
          </select>
        </Field>

        {result && <Result ok={result.ok} warn={result.warning}>{result.message}</Result>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btnGhost} onClick={test} disabled={testing || busy}><PlugZap className="w-4 h-4" />{testing ? 'Testing…' : 'Test Connection'}</button>
          <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
          <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
};

const SyncModal: React.FC<{ item: Row; onClose: () => void; onDone: () => void }> = ({ item, onClose, onDone }) => {
  const toast = useToast();
  const [range, setRange] = useState(false);
  const [f, setF] = useState({ from: today(), to: today() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      const r = await api<Row>(`/attendance/integrations/${item.id}/sync`, 'POST', range ? f : {});
      toast(r.status === 'running' ? r.message : `Sync ${r.status}: ${r.recordsImported} imported, ${r.duplicates} duplicates, ${r.errors} errors`, r.status === 'failed' ? 'error' : 'success');
      onDone();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Sync ${item.name}`} size="sm" onClose={onClose}>
      <form onSubmit={run} className="space-y-3" noValidate>
        <label className="flex items-center gap-2 text-sm"><input type="radio" checked={!range} onChange={() => setRange(false)} />New records since the last sync</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" checked={range} onChange={() => setRange(true)} />A date range</label>
        {range && <div className="grid grid-cols-2 gap-3">
          <Field label="From" error={errors.from} required><input type="date" className={inputCls} max={today()} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="To" error={errors.to} required><input type="date" className={inputCls} max={today()} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        </div>}
        <Note>Records already imported are never added twice.</Note>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}><RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />{busy ? 'Syncing…' : 'Sync Now'}</button></div>
      </form>
    </Modal>
  );
};

export const IntegrationsPage: React.FC = () => {
  const toast = useToast();
  const [q, setQ] = useState(''), [type, setType] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const [form, setForm] = useState<{ id?: string; type?: string } | null>(null);
  const [picker, setPicker] = useState(false);
  const [sync, setSync] = useState<Row | null>(null);
  const [busyId, setBusyId] = useState('');
  const { data, loading, error, reload } = useAsync(() => api<Row>('/attendance/integrations' + qs({ q: dq, type, status, page })), [dq, type, status, page]);
  // refresh while a sync is running
  useEffect(() => { if (!data?.items.some((i: Row) => i.syncing)) return; const t = setInterval(reload, 4000); return () => clearInterval(t); }, [data, reload]);

  const act = async (i: Row, path: string, done: (r: Row) => string) => {
    setBusyId(i.id);
    try { const r = await api<Row>(`/attendance/integrations/${i.id}/${path}`, 'POST', {}); toast(done(r), r.ok === false ? 'error' : 'success'); reload(); } catch (x) { toast(failMsg(x), 'error'); } finally { setBusyId(''); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Integrations" subtitle="Import attendance from machines and external systems. Everything imported goes through the same attendance rules as live punches."
        actions={<><a className={btnGhost} href="#/import-attendance"><Upload className="w-4 h-4" />Import file</a><button className={btnPrimary} onClick={() => setPicker(true)}><Plus className="w-4 h-4" />Add integration</button></>} />
      <section className={card}>
        <div className="p-4 flex flex-wrap gap-2">
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search integrations" />
          <FilterSelect label="All types" value={type} onChange={(v) => { setType(v); setPage(1); }} options={Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))} />
          <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'enabled', label: 'Enabled' }, { value: 'disabled', label: 'Disabled' }]} />
        </div>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No integrations yet" hint="Add an API, SQL Database or SFTP integration, or import a CSV / Excel file." action={<button className={btnPrimary} onClick={() => setPicker(true)}><Plus className="w-4 h-4" />Add integration</button>} /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Integration Name', 'Type', 'Status', 'Last Sync', 'Next Sync', 'Records Processed', 'Records Imported', 'Errors', '']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((i: Row) => (
                <tr key={i.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white whitespace-nowrap">{i.name}{i.vendor !== 'generic' && <span className="ml-1 text-xs text-slate-400">{i.vendor}</span>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{TYPE_LABEL[i.type]}</td>
                  <td className="px-4 py-2.5"><div className="flex flex-wrap gap-1 items-center">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${i.enabled ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300'}`}>{i.enabled ? 'Enabled' : 'Disabled'}</span>
                    <span title={i.lastError || undefined}><Badge map={HEALTH} value={i.health} /></span>{i.syncing && <span className="text-xs text-indigo-600">syncing…</span>}
                  </div>{i.lastSuccessAt && <div className="text-xs text-slate-400 mt-0.5">Last success {when(i.lastSuccessAt)}</div>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{when(i.lastSyncAt)}</td><td className="px-4 py-2.5 whitespace-nowrap">{i.enabled && i.scheduleMinutes ? when(i.nextSyncAt) : '—'}</td>
                  <td className="px-4 py-2.5">{i.recordsProcessed}</td><td className="px-4 py-2.5">{i.recordsImported}</td><td className="px-4 py-2.5">{i.errors ? <span className="text-rose-600">{i.errors}</span> : 0}</td>
                  <td className="px-4 py-2.5"><RowActions>
                    <IconBtn label="Edit" onClick={() => setForm({ id: i.id })}><Pencil className="w-4 h-4" /></IconBtn>
                    <IconBtn label="Test Connection" onClick={() => !busyId && act(i, 'test', (r) => r.message)}><PlugZap className={`w-4 h-4 ${busyId === i.id ? 'animate-pulse' : ''}`} /></IconBtn>
                    <IconBtn label="Sync Now" onClick={() => (i.enabled ? setSync(i) : toast('Enable this integration before syncing', 'error'))}><RefreshCw className="w-4 h-4" /></IconBtn>
                    <IconBtn label={i.enabled ? 'Disable' : 'Enable'} onClick={() => act(i, i.enabled ? 'disable' : 'enable', () => (i.enabled ? 'Integration disabled' : 'Integration enabled'))}><Power className={`w-4 h-4 ${i.enabled ? 'text-emerald-600' : ''}`} /></IconBtn>
                    <a title="View Logs" aria-label="View Logs" className="p-1.5 text-slate-500 hover:text-indigo-600" href={`#/integration-logs?integration=${i.id}`}><ScrollText className="w-4 h-4" /></a>
                  </RowActions></td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      {picker && <Modal title="Add integration" size="sm" onClose={() => setPicker(false)}>
        <div className="space-y-2">{Object.entries(TYPE_LABEL).map(([t, label]) => (
          <button key={t} className={`${btnGhost} w-full justify-start`} onClick={() => { setPicker(false); setForm({ type: t }); }}>{label}<span className="text-xs text-slate-400 ml-1">{{ api: 'machines with an HTTP API', sql: 'MySQL, SQL Server, PostgreSQL', sftp: 'CSV / Excel / TXT files' }[t]}</span></button>))}</div>
      </Modal>}
      {form && <IntegrationForm {...form} onClose={() => setForm(null)} onDone={() => { setForm(null); reload(); }} />}
      {sync && <SyncModal item={sync} onClose={() => setSync(null)} onDone={() => { setSync(null); reload(); }} />}
    </div>
  );
};

// ======================================================================
// Integration logs
// ======================================================================
const LogDetail: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => api<Row>(`/attendance/integration-logs/${id}`), [id]);
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try { const r = await api<Row>(`/attendance/integration-logs/${id}/retry`, 'POST', {}); toast(r.status === 'running' ? r.message : `Retry ${r.status}: ${r.recordsImported} imported`, r.status === 'failed' ? 'error' : 'success'); onChanged(); reload(); }
    catch (x) { toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Sync details" size="lg" onClose={onClose}>
      {error ? <ErrorState error={error} /> : loading || !data ? <Spinner /> : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-slate-900 dark:text-white">{data.integration}</span><Badge map={SYNC_STATUS} value={data.status} /><span className="text-xs text-slate-500">{data.trigger === 'scheduled' ? 'Scheduled' : data.trigger === 'retry' ? 'Retry' : data.trigger === 'range' ? `Date range ${data.from} to ${data.to}` : 'Manual'} · {data.startedBy}</span></div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {([['Started', when(data.startTime)], ['Ended', when(data.endTime)], ['Records read', data.recordsRead], ['Imported', data.recordsImported], ['Duplicates', data.duplicates], ['Unmapped', data.unmapped], ['Invalid', data.invalid], ['Failed', data.failed]] as [string, React.ReactNode][]).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2"><div className="text-xs text-slate-500">{k}</div><div className="font-medium text-slate-900 dark:text-white">{v}</div></div>))}
          </div>
          {data.errorMessage && <Result ok={false}>{data.errorMessage}</Result>}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">Errors{data.problems.length >= 200 ? ' (first 200)' : ''}</h3>
            {!data.problems.length ? <p className="text-slate-500">No errors.</p> : (
              <div className="max-h-72 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg"><table className="w-full text-sm"><Th cols={['Record', 'Problem']} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.problems.map((p: Row, i: number) => <tr key={i}><td className="px-4 py-2 whitespace-nowrap">{p.ref}</td><td className="px-4 py-2">{p.message}</td></tr>)}</tbody></table></div>)}
          </div>
          <div className="flex justify-end gap-2"><button className={btnGhost} onClick={onClose}>Close</button>
            {data.retriable && <button className={btnPrimary} disabled={busy} onClick={retry}><RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />{busy ? 'Retrying…' : 'Retry'}</button>}</div>
        </div>
      )}
    </Modal>
  );
};

export const IntegrationLogsPage: React.FC<{ initialIntegration?: string }> = ({ initialIntegration = '' }) => {
  const [integration, setIntegration] = useState(initialIntegration), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const [open, setOpen] = useState('');
  const list = useAsync(() => api<Row>('/attendance/integrations?limit=100'), []);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/attendance/integration-logs' + qs({ integrationId: integration, status, page })), [integration, status, page]);
  useEffect(() => { if (!data?.items.some((l: Row) => l.status === 'running')) return; const t = setInterval(reload, 4000); return () => clearInterval(t); }, [data, reload]);
  return (
    <div className="space-y-4">
      <PageHeader title="Integration Logs" subtitle="Every sync, with what was read and imported and the details of any errors." />
      <section className={card}>
        <div className="p-4 flex flex-wrap gap-2">
          <FilterSelect label="All integrations" value={integration} onChange={(v) => { setIntegration(v); setPage(1); }} options={(list.data?.items || []).map((i: Row) => ({ value: i.id, label: i.name }))} />
          <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={Object.entries(SYNC_STATUS).map(([value, [label]]) => ({ value, label }))} />
          <button className={btnGhost} onClick={reload}><RefreshCw className="w-4 h-4" />Refresh</button>
        </div>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No syncs yet" hint="Syncs appear here once an integration has run." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Integration', 'Start Time', 'End Time', 'Status', 'Records Read', 'Records Imported', 'Duplicates', 'Errors', '']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((l: Row) => (
                <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white whitespace-nowrap">{l.integration}{l.trigger !== 'manual' && <span className="ml-1 text-xs text-slate-400">{l.trigger}</span>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{when(l.startTime)}</td><td className="px-4 py-2.5 whitespace-nowrap">{when(l.endTime)}</td>
                  <td className="px-4 py-2.5"><Badge map={SYNC_STATUS} value={l.status} /></td>
                  <td className="px-4 py-2.5">{l.recordsRead}</td><td className="px-4 py-2.5">{l.recordsImported}</td><td className="px-4 py-2.5">{l.duplicates}</td><td className="px-4 py-2.5">{l.errors ? <span className="text-rose-600">{l.errors}</span> : 0}</td>
                  <td className="px-4 py-2.5"><button className={btnGhost} onClick={() => setOpen(l.id)}>Details</button></td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      {open && <LogDetail id={open} onClose={() => setOpen('')} onChanged={reload} />}
    </div>
  );
};

// ======================================================================
// Employee mapping
// ======================================================================
const useIntegrationOptions = () => { const { data } = useAsync(() => api<Row>('/attendance/integrations?limit=100'), []); return (data?.items || []) as Row[]; };

const MappingForm: React.FC<{ item?: Row; onClose: () => void; onDone: () => void }> = ({ item, onClose, onDone }) => {
  const toast = useToast();
  const integrations = useIntegrationOptions();
  const [f, setF] = useState({ externalId: item?.externalId || '', employeeId: item?.employee?.code || '', integrationId: item?.integrationId || '', note: item?.note || '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      const r = await api<Row>(item ? `/attendance/employee-mappings/${item.id}` : '/attendance/employee-mappings', item ? 'PUT' : 'POST', { ...f, integrationId: f.integrationId || undefined });
      toast(r.reprocessed?.imported ? `Mapping saved. ${r.reprocessed.imported} waiting punches imported.` : 'Mapping saved'); onDone();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={item ? 'Edit mapping' : 'Add mapping'} size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        <Field label="Machine / External ID" required error={errors.externalId}><input className={inputCls} maxLength={64} placeholder="1045" value={f.externalId} onChange={(e) => set('externalId', e.target.value)} /></Field>
        <Field label="HRMS Employee ID" required error={errors.employeeId} hint="For example RLC0021"><input className={inputCls} maxLength={30} placeholder="RLC0021" value={f.employeeId} onChange={(e) => set('employeeId', e.target.value)} /></Field>
        <Field label="Applies to" error={errors.integrationId}><select className={inputCls} value={f.integrationId} onChange={(e) => set('integrationId', e.target.value)}><option value="">All integrations and imports</option>{integrations.map((i) => <option key={i.id} value={i.id}>{i.name} only</option>)}</select></Field>
        <Field label="Note"><input className={inputCls} maxLength={200} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
};

const BulkMappingForm: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const toast = useToast();
  const integrations = useIntegrationOptions();
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [integrationId, setIntegrationId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState<Row | null>(null);
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => { const x = e.target.files?.[0]; if (!x) return; try { setFile(await readFile(x, 5)); setErr(''); } catch (z) { setErr(failMsg(z)); } };
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api<Row>('/attendance/employee-mappings/bulk', 'POST', { ...(file ? { file } : { text }), integrationId: integrationId || undefined }); setRes(r); toast(`${r.created} added, ${r.updated} updated${r.skipped ? `, ${r.skipped} skipped` : ''}`); onDone(); }
    catch (x) { setErr(x instanceof ApiError ? x.fields?.file || x.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Bulk mapping" onClose={onClose}>
      <form onSubmit={go} className="space-y-3" noValidate>
        <Note>One mapping per line: the machine / external ID, then the HRMS Employee ID, separated by a comma or tab (for example <code>1045,RLC0021</code>). Existing external IDs are updated. You can also upload a CSV or Excel file with the same two columns.</Note>
        <Field label="Paste mappings" error={!file ? err : undefined}><textarea className={`${inputCls} font-mono`} rows={6} disabled={!!file} placeholder={'1045,RLC0021\n1046,RLC0022'} value={text} onChange={(e) => { setText(e.target.value); setErr(''); }} /></Field>
        <Field label="…or upload a file" error={file ? err : undefined}>
          <div className="flex items-center gap-2"><input type="file" accept=".csv,.xlsx,.txt" aria-label="Mapping file" onChange={pick} className="text-sm" />{file && <button type="button" className={btnGhost} onClick={() => setFile(null)}>Remove</button>}</div>
        </Field>
        <Field label="Applies to"><select className={inputCls} value={integrationId} onChange={(e) => setIntegrationId(e.target.value)}><option value="">All integrations and imports</option>{integrations.map((i) => <option key={i.id} value={i.id}>{i.name} only</option>)}</select></Field>
        {res && <div className="space-y-2"><Result ok warn={res.skipped > 0}>{res.created} added, {res.updated} updated, {res.skipped} skipped{res.reprocessed?.imported ? `. ${res.reprocessed.imported} waiting punches imported.` : '.'}</Result>
          {res.problems.length > 0 && <div className="max-h-40 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg"><table className="w-full text-sm"><Th cols={['Line', 'Problem']} /><tbody>{res.problems.map((p: Row, i: number) => <tr key={i}><td className="px-4 py-1.5">{p.row}</td><td className="px-4 py-1.5">{p.message}</td></tr>)}</tbody></table></div>}</div>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>{res ? 'Close' : 'Cancel'}</button><button className={btnPrimary} disabled={busy || (!file && !text.trim())}><UploadCloud className="w-4 h-4" />{busy ? 'Importing…' : 'Import mappings'}</button></div>
      </form>
    </Modal>
  );
};

export const EmployeeMappingPage: React.FC = () => {
  const toast = useToast(), confirm = useConfirm();
  const [q, setQ] = useState(''), [scope, setScope] = useState(''), [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const [form, setForm] = useState<Row | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  const integrations = useIntegrationOptions();
  const { data, loading, error, reload } = useAsync(() => api<Row>('/attendance/employee-mappings' + qs({ q: dq, integrationId: scope, page })), [dq, scope, page]);
  const remove = async (m: Row) => {
    if (!(await confirm({ title: 'Delete mapping', message: `External ID ${m.externalId} will no longer be matched to ${m.employee?.name}. Attendance already imported is not changed.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/attendance/employee-mappings/${m.id}`, 'DELETE'); toast('Mapping deleted'); reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Employee Mapping" subtitle="Connect machine / external employee IDs to HRMS Employee IDs. No email matching is needed."
        actions={<><button className={btnGhost} onClick={() => setBulk(true)}><UploadCloud className="w-4 h-4" />Bulk mapping</button><button className={btnPrimary} onClick={() => setForm('new')}><Plus className="w-4 h-4" />Add mapping</button></>} />
      <section className={card}>
        <div className="p-4 flex flex-wrap gap-2">
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search by external ID or employee" />
          <FilterSelect label="All sources" value={scope} onChange={(v) => { setScope(v); setPage(1); }} options={[{ value: 'all', label: 'General (all sources)' }, ...integrations.map((i) => ({ value: i.id, label: i.name }))]} />
        </div>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No mappings" hint="Add a mapping like Machine ID 1045 → Employee ID RLC0021." action={<button className={btnPrimary} onClick={() => setForm('new')}><Plus className="w-4 h-4" />Add mapping</button>} /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Machine / External ID', '', 'HRMS Employee ID', 'Employee', 'Applies To', 'Note', '']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((m: Row) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5 font-mono text-slate-900 dark:text-white">{m.externalId}</td><td className="px-1 text-slate-400">→</td>
                  <td className="px-4 py-2.5 font-medium">{m.employee?.code}</td><td className="px-4 py-2.5">{m.employee?.name}</td>
                  <td className="px-4 py-2.5">{m.integration || 'All sources'}</td><td className="px-4 py-2.5 max-w-xs truncate" title={m.note}>{m.note || '—'}</td>
                  <td className="px-4 py-2.5"><RowActions><IconBtn label="Edit" onClick={() => setForm(m)}><Pencil className="w-4 h-4" /></IconBtn><IconBtn label="Delete" danger onClick={() => remove(m)}><Trash2 className="w-4 h-4" /></IconBtn></RowActions></td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      {form && <MappingForm item={form === 'new' ? undefined : form} onClose={() => setForm(null)} onDone={() => { setForm(null); reload(); }} />}
      {bulk && <BulkMappingForm onClose={() => setBulk(false)} onDone={reload} />}
    </div>
  );
};

// ======================================================================
// Unmapped records
// ======================================================================
const MapForm: React.FC<{ rec: Row; onClose: () => void; onDone: () => void }> = ({ rec, onClose, onDone }) => {
  const toast = useToast();
  const [employeeId, setEmployeeId] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api<Row>('/attendance/unmapped-records/map', 'POST', { externalId: rec.externalEmployeeId, employeeId, recordId: rec.id }); toast(`Mapped. ${r.reprocessed.imported} punch${r.reprocessed.imported === 1 ? '' : 'es'} imported${r.reprocessed.failed ? `, ${r.reprocessed.failed} failed` : ''}.`); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErr(x.fields.employeeId || x.fields.externalId || x.message); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Map employee" size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        <p className="text-sm text-slate-600 dark:text-slate-300">All waiting punches from external ID <span className="font-mono font-semibold">{rec.externalEmployeeId}</span> will be imported for this employee.</p>
        <Field label="HRMS Employee ID" required error={err}><input className={inputCls} autoFocus maxLength={30} placeholder="RLC0021" value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setErr(''); }} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy || !employeeId.trim()}><Link2 className="w-4 h-4" />Map &amp; reprocess</button></div>
      </form>
    </Modal>
  );
};

export const UnmappedRecordsPage: React.FC = () => {
  const toast = useToast();
  const [q, setQ] = useState(''), [source, setSource] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const [map, setMap] = useState<Row | null>(null);
  const [busy, setBusy] = useState('');
  const { data, loading, error, reload } = useAsync(() => api<Row>('/attendance/unmapped-records' + qs({ q: dq, source, status, page })), [dq, source, status, page]);
  const reprocess = async (body: Row, key: string) => {
    setBusy(key);
    try { const r = await api<Row>('/attendance/unmapped-records/reprocess', 'POST', body); toast(`${r.imported} imported, ${r.stillUnmapped} still unmapped, ${r.failed} failed`, r.imported ? 'success' : 'error'); reload(); } catch (x) { toast(failMsg(x), 'error'); } finally { setBusy(''); }
  };
  const counts = data?.counts || {};
  return (
    <div className="space-y-4">
      <PageHeader title="Unmapped Records" subtitle="Punches that could not be matched to an employee, or could not be saved. Map the employee and they are imported with the right attendance."
        actions={<button className={btnGhost} disabled={busy === 'all' || !data?.total} onClick={() => reprocess({ all: true }, 'all')}><RefreshCw className={`w-4 h-4 ${busy === 'all' ? 'animate-spin' : ''}`} />Reprocess all</button>} />
      <div className="flex flex-wrap gap-2 text-sm text-slate-600 dark:text-slate-300"><span>{counts.unmapped || 0} unmapped</span><span>·</span><span>{counts.failed || 0} failed</span></div>
      <section className={card}>
        <div className="p-4 flex flex-wrap gap-2">
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search external employee ID" />
          <FilterSelect label="All sources" value={source} onChange={(v) => { setSource(v); setPage(1); }} options={[{ value: 'api', label: 'API' }, { value: 'sql', label: 'SQL Database' }, { value: 'sftp', label: 'SFTP' }, { value: 'import', label: 'File import' }]} />
          <FilterSelect label="Unmapped and failed" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'unmapped', label: 'Unmapped' }, { value: 'failed', label: 'Failed' }]} />
        </div>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="Nothing to fix" hint="Every imported punch was matched to an employee." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['External Employee ID', 'Date', 'Time', 'Source', 'Error', '']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-mono text-slate-900 dark:text-white">{r.externalEmployeeId}{r.employee && <div className="font-sans text-xs text-slate-400">{r.employee}</div>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{r.date}</td><td className="px-4 py-2.5 whitespace-nowrap">{r.time}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{{ api: 'API', sql: 'SQL Database', sftp: 'SFTP', import: 'File import' }[r.source as string] || r.source}{r.integration && <div className="text-xs text-slate-400">{r.integration}</div>}</td>
                  <td className="px-4 py-2.5 text-rose-700 dark:text-rose-300">{r.error}</td>
                  <td className="px-4 py-2.5"><RowActions>
                    {r.status === 'unmapped' && <button className={btnGhost} onClick={() => setMap(r)}><Link2 className="w-3.5 h-3.5" />Map</button>}
                    <button className={btnGhost} disabled={busy === r.id} onClick={() => reprocess({ ids: [r.id] }, r.id)}><RefreshCw className={`w-3.5 h-3.5 ${busy === r.id ? 'animate-spin' : ''}`} />Reprocess</button>
                  </RowActions></td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      {map && <MapForm rec={map} onClose={() => setMap(null)} onDone={() => { setMap(null); reload(); }} />}
    </div>
  );
};

// ======================================================================
// Import attendance (CSV / Excel)
// ======================================================================
const COLS: [string, string][] = [['employeeId', 'Employee ID'], ['date', 'Date'], ['time', 'Time'], ['type', 'Punch Type'], ['recordId', 'Record ID']];
const Stat: React.FC<{ label: string; value: number; tone?: string }> = ({ label, value, tone }) => (
  <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-4 py-3"><div className="text-xs text-slate-500">{label}</div><div className={`text-xl font-semibold ${tone || 'text-slate-900 dark:text-white'}`}>{value}</div></div>
);

export const ImportAttendancePage: React.FC = () => {
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Row | null>(null);
  const [result, setResult] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const confirm = useConfirm();

  const check = async (f: { name: string; data: string }, cols: Record<string, string>) => {
    setBusy(true); setErr(''); setResult(null);
    try { const p = await api<Row>('/attendance/import/preview', 'POST', { file: f, columns: cols }); setPreview(p); setColumns(p.columns); }
    catch (x) { setPreview(null); setErr(x instanceof ApiError ? x.fields?.file || x.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const x = e.target.files?.[0]; e.target.value = '';
    if (!x) return;
    try { const f = await readFile(x, 10); setFile(f); setColumns({}); await check(f, {}); } catch (z) { setErr(failMsg(z)); }
  };
  const doImport = async () => {
    if (!file || !preview) return;
    if (!(await confirm({ title: 'Import attendance', message: `${preview.valid} valid record${preview.valid === 1 ? '' : 's'} will be imported${preview.unmapped ? `, and ${preview.unmapped} for unknown employees held under Unmapped Records` : ''}. ${preview.invalid} invalid and ${preview.duplicates} duplicate record${preview.duplicates === 1 ? ' is' : 's are'} skipped.`, confirmLabel: 'Import' }))) return;
    setBusy(true); setErr('');
    try { const r = await api<Row>('/attendance/import', 'POST', { file, columns }); setResult(r); setPreview(null); setFile(null); toast(`${r.imported} punches imported`); }
    catch (x) { setErr(x instanceof ApiError ? x.fields?.file || x.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  const headers: string[] = preview?.headers || [];
  const ready = !!preview?.canImport;
  const unmappedList = useMemo(() => (preview?.unmappedIds || []) as Row[], [preview]);
  return (
    <div className="space-y-4">
      <PageHeader title="Import Attendance" subtitle="Upload a CSV or Excel file of punches. Nothing is imported until you have reviewed the check below." />
      <section className={`${card} p-5 space-y-4`}>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Attendance file (.csv or .xlsx, up to 10 MB)</label>
          <input type="file" accept=".csv,.xlsx,.txt" aria-label="Attendance file" onChange={pick} className="text-sm" disabled={busy} />
          <Note>Columns needed: Employee ID (HRMS Employee ID or machine ID), Date, and Time (or a date that includes the time). Punch Type (IN / OUT) and Record ID are optional.</Note>
        </div>
        {err && <Result ok={false}>{err}</Result>}
        {busy && !preview && <Spinner label="Checking the file…" />}
        {preview && (<>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <Stat label="Records in file" value={preview.total} /><Stat label="Valid" value={preview.valid} tone="text-emerald-600" /><Stat label="Invalid" value={preview.invalid} tone={preview.invalid ? 'text-rose-600' : undefined} />
            <Stat label="Unmapped employees" value={preview.unmapped} tone={preview.unmapped ? 'text-amber-600' : undefined} /><Stat label="Duplicate punches" value={preview.duplicates} />
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Columns used</h3>
            <div className="grid sm:grid-cols-5 gap-2">{COLS.map(([k, label]) => (
              <Field key={k} label={label}><select className={inputCls} value={columns[k] || ''} onChange={(e) => { const c = { ...columns, [k]: e.target.value }; setColumns(c); file && check(file, c); }}>
                <option value="">{k === 'employeeId' || k === 'date' ? 'Choose…' : 'None'}</option>{headers.map((h) => <option key={h} value={h}>{h}</option>)}</select></Field>))}</div>
          </div>
          {preview.message && <Result ok={false}>{preview.message}</Result>}
          {preview.invalid > 0 && (<div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">Invalid records (not imported){preview.invalid > preview.invalidRows.length ? ` · first ${preview.invalidRows.length}` : ''}</h3>
            <div className="max-h-56 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg"><table className="w-full text-sm"><Th cols={['Row', 'Problem']} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{preview.invalidRows.map((r: Row, i: number) => <tr key={i}><td className="px-4 py-1.5 whitespace-nowrap">{r.ref}</td><td className="px-4 py-1.5">{r.message}</td></tr>)}</tbody></table></div></div>)}
          {unmappedList.length > 0 && (<div><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">Unmapped employees</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">{unmappedList.map((u) => `${u.externalId} (${u.count})`).join(', ')}. These are kept under <a className="text-indigo-600 underline" href="#/unmapped-records">Unmapped Records</a> until you map them.</p></div>)}
          {preview.duplicates > 0 && <Note>{preview.duplicates} punch{preview.duplicates === 1 ? ' was' : 'es were'} already imported or repeated in the file and will be skipped.</Note>}
          <div className="flex justify-end"><button className={btnPrimary} disabled={busy || !ready} onClick={doImport}><Upload className="w-4 h-4" />{busy ? 'Importing…' : `Import ${preview.valid} valid record${preview.valid === 1 ? '' : 's'}`}</button></div>
        </>)}
        {result && <Result ok>{result.imported} punches imported. {result.duplicates} duplicates, {result.invalid} invalid and {result.unmapped} unmapped records.{result.failed ? ` ${result.failed} could not be saved (see Unmapped Records).` : ''}</Result>}
      </section>
    </div>
  );
};
