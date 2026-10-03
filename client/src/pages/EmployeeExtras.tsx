import React, { useEffect, useState } from 'react';
import { Download, Eye, EyeOff, ExternalLink, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, fmtSize, isoDate, qs, readFile } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, Pagination, Spinner, useAsync, useConfirm, useToast } from '../components/ui';

// Layout pieces shared with the profile page
export const Row: React.FC<{ label: string; value?: React.ReactNode }> = ({ label, value }) => (
  <div><dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt><dd className="text-sm text-slate-900 dark:text-slate-100 mt-0.5 break-words">{value || '—'}</dd></div>
);
export const Section: React.FC<{ title: string; actions?: React.ReactNode; children: React.ReactNode }> = ({ title, actions, children }) => (
  <section className={`${card} p-5`}>
    <div className="flex items-center justify-between mb-4"><h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>{actions}</div>
    {children}
  </section>
);
export const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{children}</dl>;

// ---------- documents ----------
const TYPES: [string, string][] = [['aadhaar', 'Aadhaar'], ['pan', 'PAN'], ['passport', 'Passport'], ['driving_licence', 'Driving Licence'], ['voter_id', 'Voter ID'], ['other', 'Other']];

const DocNumber: React.FC<{ code: string; doc: any }> = ({ code, doc }) => {
  const [value, setValue] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => { if (value) { const t = setTimeout(() => setValue(null), 30000); return () => clearTimeout(t); } }, [value]); // the full number only lives in memory briefly
  if (!doc.number) return <span className="text-slate-400">No number</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{value || doc.number}</span>
      {value
        ? <button aria-label="Hide number" className="text-slate-500 cursor-pointer" onClick={() => setValue(null)}><EyeOff className="w-4 h-4" /></button>
        : <button className="text-indigo-600 dark:text-indigo-400 hover:underline text-xs flex items-center gap-1 cursor-pointer" onClick={async () => { try { setValue((await api<{ value: string }>(`/employees/${code}/documents/${doc.id}/reveal`, 'POST', {})).value); } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not reveal', 'error'); } }}><Eye className="w-4 h-4" />Reveal</button>}
    </span>
  );
};

const DocumentModal: React.FC<{ code: string; doc: any | null; onClose: () => void; onSaved: () => void }> = ({ code, doc, onClose, onSaved }) => {
  const toast = useToast();
  const [v, setV] = useState({ type: doc?.type || 'passport', number: '', issueDate: isoDate(doc?.issueDate), expiryDate: isoDate(doc?.expiryDate), notes: doc?.notes || '', employeeVisible: doc?.employeeVisible ?? true });
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, val: any) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body: Record<string, any> = { ...v };
      if (doc) delete body.type;
      if (!body.number) delete body.number; // blank = keep the stored number
      if (file) body.file = await readFile(file);
      await api(`/employees/${code}/documents${doc ? '/' + doc.id : ''}`, doc ? 'PUT' : 'POST', body);
      toast(doc ? 'Document updated' : 'Document added'); onSaved(); onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields); else toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally { setBusy(false); }
  };
  return (
    <Modal title={doc ? 'Edit document' : 'Add document'} onClose={onClose} size="lg">
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Document Type" error={errors.type}>
            <select className={inputCls} value={v.type} disabled={!!doc} onChange={(e) => set('type', e.target.value)}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          <Field label="Document Number" error={errors.number} hint={doc?.number ? `On file: ${doc.number}. Leave blank to keep.` : 'Encrypted before saving'}>
            <input className={inputCls} autoComplete="off" value={v.number} onChange={(e) => set('number', e.target.value)} />
          </Field>
          <Field label="Issue Date" error={errors.issueDate}><input type="date" className={inputCls} value={v.issueDate} onChange={(e) => set('issueDate', e.target.value)} /></Field>
          <Field label="Expiry Date" error={errors.expiryDate}><input type="date" className={inputCls} value={v.expiryDate} onChange={(e) => set('expiryDate', e.target.value)} /></Field>
          <Field label={doc?.file ? 'Replace file' : 'Document File'} error={errors.file} hint={doc?.file ? `Current: ${doc.file.name}` : 'PDF, PNG, JPG or WebP, up to 5 MB'} className="sm:col-span-2">
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className={inputCls} onChange={(e) => { setFile(e.target.files?.[0] || null); setErrors({ ...errors, file: '' }); }} />
          </Field>
          <Field label="Notes" className="sm:col-span-2"><textarea rows={2} className={inputCls} value={v.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          <label className="sm:col-span-2 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={v.employeeVisible} onChange={(e) => set('employeeVisible', e.target.checked)} />The employee can see this document</label>
        </div>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
};

export const Documents: React.FC<{ code: string; canManage: boolean }> = ({ code, canManage }) => {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useAsync(() => api<any[]>(`/employees/${code}/documents`), [code]);
  const [modal, setModal] = useState<{ doc: any | null } | null>(null);
  const remove = async (d: any) => {
    if (!(await confirm({ title: 'Delete document', message: `Delete the ${d.typeLabel} document and its file? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/employees/${code}/documents/${d.id}`, 'DELETE'); toast('Document deleted'); reload(); } catch (e) { toast(e instanceof ApiError ? e.message : 'Delete failed', 'error'); }
  };
  const url = (d: any, download?: boolean) => `/api/employees/${code}/documents/${d.id}/file${download ? '?download=1' : ''}`;
  const icon = 'p-1.5 text-slate-500 hover:text-indigo-600 cursor-pointer inline-flex';
  return (
    <Section title="Documents" actions={canManage && <button className={btnGhost} onClick={() => setModal({ doc: null })}><Plus className="w-4 h-4" />Add</button>}>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title="No documents on file" /> : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {data!.map((d) => {
            const expired = d.expiryDate && new Date(d.expiryDate) < new Date();
            return (
              <li key={d.id} className="py-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-white">{d.typeLabel}{!d.employeeVisible && <span className="ml-2 text-xs font-normal text-slate-500">HR only</span>}</div>
                  <div className="text-sm text-slate-600 dark:text-slate-300"><DocNumber code={code} doc={d} /></div>
                  <div className="text-xs text-slate-500">Issued {fmtDate(d.issueDate)} · Expires {fmtDate(d.expiryDate)}{expired && <span className="ml-1 text-rose-600 dark:text-rose-400 font-medium">(expired)</span>}</div>
                  {d.file && <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5"><FileText className="w-3.5 h-3.5" />{d.file.name} · {fmtSize(d.file.size)}</div>}
                  {d.notes && <div className="text-xs text-slate-500 mt-0.5">{d.notes}</div>}
                </div>
                <div className="flex gap-1">
                  {d.file && <>
                    <a className={icon} href={url(d)} target="_blank" rel="noopener noreferrer" aria-label={`View ${d.typeLabel} file`} title="View"><ExternalLink className="w-4 h-4" /></a>
                    <a className={icon} href={url(d, true)} aria-label={`Download ${d.typeLabel} file`} title="Download"><Download className="w-4 h-4" /></a>
                  </>}
                  {canManage && <>
                    <button className={icon} aria-label={`Edit or replace ${d.typeLabel}`} title="Edit / replace" onClick={() => setModal({ doc: d })}><Pencil className="w-4 h-4" /></button>
                    <button className={`${icon} hover:text-rose-600`} aria-label={`Delete ${d.typeLabel}`} title="Delete" onClick={() => remove(d)}><Trash2 className="w-4 h-4" /></button>
                  </>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {modal && <DocumentModal code={code} doc={modal.doc} onClose={() => setModal(null)} onSaved={reload} />}
    </Section>
  );
};

// ---------- timeline ----------
export const Timeline: React.FC<{ code: string }> = ({ code }) => {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsync(() => api<any>(`/employees/${code}/timeline${qs({ page, limit: 10 })}`), [code, page]);
  return (
    <Section title="Activity Timeline">
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title="No activity yet" /> : (
        <>
          <ol className={`relative border-l border-slate-200 dark:border-slate-700 ml-2 space-y-4 ${loading ? 'opacity-60' : ''}`}>
            {data.items.map((a: any) => (
              <li key={a.id} className="ml-4">
                <span className="absolute -left-1.5 mt-1.5 w-3 h-3 rounded-full bg-indigo-500 border-2 border-white dark:border-slate-900" aria-hidden />
                <div className="text-sm font-medium text-slate-900 dark:text-white">{a.action}</div>
                {a.detail && <div className="text-xs text-slate-500 dark:text-slate-400">{a.detail}</div>}
                <div className="text-xs text-slate-500 dark:text-slate-400">{fmtDateTime(a.at)} · {a.user || 'System'}</div>
              </li>
            ))}
          </ol>
          {data.pages > 1 && <div className="-mx-5 -mb-5 mt-4"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></div>}
        </>
      )}
    </Section>
  );
};
