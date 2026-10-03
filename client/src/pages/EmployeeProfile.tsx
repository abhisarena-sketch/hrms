import React, { useEffect, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, isoDate } from '../api';
import { Avatar, btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, Spinner, StatusBadge, useAsync, useConfirm, useToast } from '../components/ui';
import { go } from '../components/Layout';

const Row: React.FC<{ label: string; value?: React.ReactNode }> = ({ label, value }) => (
  <div><dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt><dd className="text-sm text-slate-900 dark:text-slate-100 mt-0.5 break-words">{value || '—'}</dd></div>
);
const Section: React.FC<{ title: string; actions?: React.ReactNode; children: React.ReactNode }> = ({ title, actions, children }) => (
  <section className={`${card} p-5`}>
    <div className="flex items-center justify-between mb-4"><h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>{actions}</div>
    {children}
  </section>
);
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{children}</dl>;

const SensitiveRow: React.FC<{ code: string; field: 'aadhaar' | 'pan'; label: string; masked: string | null }> = ({ code, field, label, masked }) => {
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  // The full value only lives in memory briefly
  useEffect(() => { if (value) { const t = setTimeout(() => setValue(null), 30000); return () => clearTimeout(t); } }, [value]);
  const reveal = async () => {
    setBusy(true);
    try { setValue((await api<{ value: string }>(`/employees/${code}/reveal`, 'POST', { field })).value); } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not reveal', 'error'); } finally { setBusy(false); }
  };
  return (
    <div>
      <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="text-sm mt-0.5 flex items-center gap-2 text-slate-900 dark:text-slate-100">
        <span className="font-mono">{value || masked || 'Not on file'}</span>
        {masked && (value
          ? <button onClick={() => setValue(null)} className="text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer" aria-label={`Hide ${label}`}><EyeOff className="w-4 h-4" /></button>
          : <button disabled={busy} onClick={reveal} className="text-indigo-600 dark:text-indigo-400 hover:underline text-xs flex items-center gap-1 cursor-pointer"><Eye className="w-4 h-4" />Reveal</button>)}
      </dd>
    </div>
  );
};

const PREV_FIELDS: [string, string, string?][] = [
  ['employer', 'Previous Employer'], ['designation', 'Designation'], ['employmentType', 'Employment Type'], ['dateOfJoining', 'Date of Joining', 'date'], ['dateOfLeaving', 'Date of Leaving', 'date'],
  ['lastDrawnSalary', 'Last Drawn Salary (INR)', 'number'], ['reasonForLeaving', 'Reason for Leaving'], ['location', 'Location'], ['previousEmployeeId', 'Previous Employee ID'],
  ['contactPerson', 'Contact Person'], ['contactPhone', 'Contact Phone', 'tel'], ['contactEmail', 'Contact Email', 'email'],
];

const PreviousModal: React.FC<{ code: string; rec: any | null; onClose: () => void; onSaved: () => void }> = ({ code, rec, onClose, onSaved }) => {
  const toast = useToast();
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries([...PREV_FIELDS.map(([k, , t]) => [k, t === 'date' ? isoDate(rec?.[k]) : rec?.[k] ?? '']), ['notes', rec?.notes ?? '']]));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.employer.trim()) return setErrors({ employer: 'Required' });
    setBusy(true);
    try {
      await api(`/employees/${code}/previous-employment${rec ? '/' + rec._id : ''}`, rec ? 'PUT' : 'POST', v);
      toast(rec ? 'Record updated' : 'Record added'); onSaved(); onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields); else toast(err instanceof ApiError ? err.message : 'Save failed', 'error');
    } finally { setBusy(false); }
  };
  return (
    <Modal title={rec ? 'Edit previous employment' : 'Add previous employment'} onClose={onClose} size="lg">
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid sm:grid-cols-2 gap-3">
          {PREV_FIELDS.map(([k, label, type]) => (
            <Field key={k} label={label} error={errors[k]} required={k === 'employer'}>
              <input className={inputCls} type={type || 'text'} min={type === 'number' ? 0 : undefined} value={v[k]} onChange={(e) => { setV({ ...v, [k]: e.target.value }); setErrors({ ...errors, [k]: '' }); }} />
            </Field>
          ))}
          <Field label="Notes" className="sm:col-span-2"><textarea rows={2} className={inputCls} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
        </div>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
};

const PreviousEmployment: React.FC<{ code: string }> = ({ code }) => {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useAsync(() => api<any[]>(`/employees/${code}/previous-employment`), [code]);
  const [modal, setModal] = useState<{ rec: any | null } | null>(null);
  const [view, setView] = useState<any | null>(null);
  const remove = async (r: any) => {
    if (!(await confirm({ title: 'Delete record', message: `Delete previous employment at ${r.employer}? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/employees/${code}/previous-employment/${r._id}`, 'DELETE'); toast('Record deleted'); reload(); } catch (e) { toast(e instanceof ApiError ? e.message : 'Delete failed', 'error'); }
  };
  return (
    <Section title="Previous Employment" actions={<button className={btnGhost} onClick={() => setModal({ rec: null })}><Plus className="w-4 h-4" />Add</button>}>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title="No previous employment recorded" /> : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {data!.map((r) => (
            <li key={r._id} className="py-3 flex flex-wrap items-start justify-between gap-2">
              <button className="text-left cursor-pointer" onClick={() => setView(r)}>
                <div className="text-sm font-medium text-slate-900 dark:text-white">{r.employer}{r.designation && <span className="font-normal text-slate-500"> · {r.designation}</span>}</div>
                <div className="text-xs text-slate-500">{fmtDate(r.dateOfJoining)} – {fmtDate(r.dateOfLeaving)}{r.location && ` · ${r.location}`}</div>
              </button>
              <div className="flex gap-1">
                <button className="p-1.5 text-slate-500 hover:text-indigo-600 cursor-pointer" aria-label={`Edit ${r.employer}`} onClick={() => setModal({ rec: r })}><Pencil className="w-4 h-4" /></button>
                <button className="p-1.5 text-slate-500 hover:text-rose-600 cursor-pointer" aria-label={`Delete ${r.employer}`} onClick={() => remove(r)}><Trash2 className="w-4 h-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {modal && <PreviousModal code={code} rec={modal.rec} onClose={() => setModal(null)} onSaved={reload} />}
      {view && (
        <Modal title={view.employer} onClose={() => setView(null)} size="lg">
          <Grid>
            {PREV_FIELDS.slice(1).map(([k, label, type]) => <Row key={k} label={label} value={type === 'date' ? fmtDate(view[k]) : type === 'number' && view[k] != null ? `₹${Number(view[k]).toLocaleString('en-IN')}` : view[k]} />)}
            <Row label="Notes" value={view.notes} />
          </Grid>
        </Modal>
      )}
    </Section>
  );
};

const ReportingChain: React.FC<{ code: string }> = ({ code }) => {
  const { data, error } = useAsync(() => api<{ label: string; name?: string; code?: string }[]>(`/employees/${code}/hierarchy`), [code]);
  if (error || !data) return null;
  return (
    <Section title="Reporting Chain">
      <div className="flex flex-wrap items-stretch gap-2">
        {data.map((c, i) => (
          <React.Fragment key={c.label}>
            {i > 0 && <ArrowRight className="w-4 h-4 text-slate-400 self-center shrink-0" aria-hidden />}
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 min-w-32">
              <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">{c.label}</div>
              <div className={`text-sm ${c.name ? 'font-medium text-slate-900 dark:text-white' : 'text-slate-400'}`}>{c.name || 'Not assigned'}</div>
            </div>
          </React.Fragment>
        ))}
      </div>
    </Section>
  );
};

export const EmployeeProfile: React.FC<{ code: string }> = ({ code }) => {
  const toast = useToast();
  const confirm = useConfirm();
  const { data: e, loading, error, reload } = useAsync(() => api<any>(`/employees/${code}`), [code]);
  if (loading && !e) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const setStatus = async (status: string) => {
    const deactivate = status === 'inactive';
    if (deactivate && !(await confirm({ title: 'Deactivate employee', message: `Deactivate ${e.fullName}? Their login (if any) will also be disabled.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/employees/${code}/status`, 'POST', { status }); toast(deactivate ? 'Employee deactivated' : 'Employee activated'); reload(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Failed', 'error'); }
  };
  return (
    <div className="space-y-5">
      <div className={`${card} p-5 flex flex-wrap items-center gap-4`}>
        <Avatar name={e.fullName} src={e.profilePicture} size={72} />
        <div className="flex-1 min-w-48">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">{e.fullName} <StatusBadge status={e.employmentStatus} /></h1>
          <p className="text-sm text-slate-500 dark:text-slate-400"><span className="font-mono text-slate-700 dark:text-slate-200">{e.employeeId}</span> · {e.designation || 'No designation'} · {e.department || 'No department'}</p>
        </div>
        <div className="flex gap-2">
          {(e.canEdit || e.canEditSelf) && <button className={btnPrimary} onClick={() => go(`employees/${code}/edit`)}><Pencil className="w-4 h-4" />Edit</button>}
          {e.canEdit && (e.employmentStatus === 'inactive' ? <button className={btnGhost} onClick={() => setStatus('active')}>Activate</button> : <button className={btnDanger} onClick={() => setStatus('inactive')}>Deactivate</button>)}
        </div>
      </div>
      <Section title="Basic Information"><Grid>
        <Row label="Employee ID" value={<span className="font-mono">{e.employeeId}</span>} /><Row label="First Name" value={e.firstName} /><Row label="Middle Name" value={e.middleName} /><Row label="Last Name" value={e.lastName} />
        <Row label="Preferred Name" value={e.preferredName} /><Row label="Date of Birth" value={fmtDate(e.dateOfBirth)} /><Row label="Gender" value={e.gender && e.gender[0].toUpperCase() + e.gender.slice(1)} />
        <Row label="Official Email" value={e.officialEmail} /><Row label="Personal Email" value={e.personalEmail} /><Row label="Mobile Number" value={e.mobile} />
      </Grid></Section>
      <Section title="Employment Information"><Grid>
        <Row label="Date of Joining" value={fmtDate(e.dateOfJoining)} /><Row label="Confirmation Date" value={fmtDate(e.confirmationDate)} /><Row label="Employment Status" value={<StatusBadge status={e.employmentStatus} />} />
        <Row label="Employee Type" value={e.employeeType} /><Row label="Department" value={e.department} /><Row label="Sub-department" value={e.subDepartment} />
        <Row label="Designation" value={e.designation} /><Row label="Job Level / Band" value={e.jobLevel} /><Row label="Business Unit" value={e.businessUnit} />
        <Row label="Location" value={e.location} /><Row label="Holiday Calendar" value={e.holidayCalendar} />
        <Row label="Reporting Manager" value={e.manager} /><Row label="HR Manager" value={e.hrManager} />
      </Grid></Section>
      <ReportingChain code={code} />
      <Section title="Contact & Address"><Grid>
        <Row label="Current Address" value={e.currentAddress} /><Row label="Permanent Address" value={e.permanentAddress} /><div />
        <Row label="Emergency Contact Name" value={e.emergencyContactName} /><Row label="Relationship" value={e.emergencyContactRelationship} /><Row label="Emergency Contact Phone" value={e.emergencyContactPhone} />
      </Grid></Section>
      {e.sensitive && (
        <Section title="Aadhaar and PAN">
          <Grid><SensitiveRow code={code} field="aadhaar" label="Aadhaar Number" masked={e.sensitive.aadhaar} /><SensitiveRow code={code} field="pan" label="PAN Number" masked={e.sensitive.pan} /></Grid>
          <p className="text-xs text-slate-400 mt-3">Each reveal is recorded in the audit log (without the number).</p>
        </Section>
      )}
      {e.canViewPrevious && <PreviousEmployment code={code} />}
    </div>
  );
};
