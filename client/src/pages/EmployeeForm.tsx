import React, { useState } from 'react';
import { api, ApiError, isoDate } from '../api';
import { btnGhost, btnPrimary, card, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useToast, Avatar } from '../components/ui';
import { go } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useMasters } from './Employees';

const EMPTY: Record<string, any> = {
  profilePicture: '', firstName: '', middleName: '', lastName: '', preferredName: '', dateOfBirth: '', gender: '', officialEmail: '', personalEmail: '', mobile: '',
  dateOfJoining: '', confirmationDate: '', employmentStatus: 'active', employeeTypeId: '', departmentId: '', subDepartmentId: '', designationId: '', jobLevelId: '', locationId: '', businessUnitId: '', holidayCalendarId: '',
  reportingManagerId: '', hrManagerId: '', currentAddress: '', permanentAddress: '', emergencyContactName: '', emergencyContactRelationship: '', emergencyContactPhone: '', aadhaar: '', pan: '',
};
const REQUIRED = ['firstName', 'lastName', 'officialEmail', 'dateOfJoining'];

// Downscale to a small JPEG so the data URL stays well under the server limit
const resize = (file: File) => new Promise<string>((resolve, reject) => {
  const img = new Image();
  img.onload = () => {
    const s = Math.min(1, 256 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    resolve(c.toDataURL('image/jpeg', 0.85));
  };
  img.onerror = () => reject(new Error('Could not read that image'));
  img.src = URL.createObjectURL(file);
});

export const EmployeeForm: React.FC<{ code?: string }> = ({ code }) => {
  const toast = useToast();
  const { isAdmin } = useAuth();
  const masters = useMasters();
  const edit = !!code;
  const people = useAsync(() => (isAdmin ? api<{ id: string; label: string }[]>('/employees/options') : Promise.resolve([])), [isAdmin]);
  const existing = useAsync(() => (code ? api<any>(`/employees/${code}`) : Promise.resolve(null)), [code]);
  const [v, setV] = useState<Record<string, any> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (existing.data && !v) {
    const e = existing.data;
    setV(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, k.includes('Date') || k === 'dateOfBirth' ? isoDate(e[k]) : e[k] ?? ''])));
  }
  if (!edit && !v) setV({ ...EMPTY });

  if (existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;
  if (!v || masters.loading || !masters.data) return <Spinner />;
  const m = masters.data;
  const limited = edit && !existing.data?.canEdit; // an employee editing their own profile
  const set = (k: string, val: any) => {
    const next = { ...v, [k]: val };
    // sub-departments belong to one department, so changing the department clears a stale choice
    if (k === 'departmentId' && !m.subDepartment.some((s) => s.id === next.subDepartmentId && s.parentId === val)) next.subDepartmentId = '';
    setV(next); setErrors({ ...errors, [k]: '', ...(k === 'departmentId' && { subDepartmentId: '' }) });
  };
  const text = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, locked = false) => (
    <Field label={label} error={errors[k]} required={REQUIRED.includes(k)}>
      <input className={inputCls} value={v[k]} onChange={(e) => set(k, e.target.value)} disabled={locked || (limited && !['preferredName', 'personalEmail', 'mobile', 'profilePicture'].includes(k) && !k.startsWith('emergency') && !k.endsWith('Address') && k !== 'aadhaar' && k !== 'pan')} {...props} />
    </Field>
  );
  const select = (k: string, label: string, opts: { value: string; label: string }[]) => (
    <Field label={label} error={errors[k]}>
      <select className={inputCls} value={v[k]} onChange={(e) => set(k, e.target.value)} disabled={limited}>
        <option value="">Select…</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  );
  const opt = (xs: { id: string; name: string; active: boolean }[], cur: string) => xs.filter((x) => x.active || x.id === cur).map((x) => ({ value: x.id, label: x.name }));
  const pplOpts = (people.data || []).filter((p) => p.id !== existing.data?.id).map((p) => ({ value: p.id, label: p.label }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!limited) REQUIRED.forEach((k) => !String(v[k]).trim() && (errs[k] = 'Required'));
    if (v.officialEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.officialEmail)) errs.officialEmail = 'Invalid email';
    if (Object.keys(errs).length) { setErrors(errs); toast('Please fix the highlighted fields', 'error'); return; }
    setBusy(true);
    try {
      const body = { ...v };
      if (!body.aadhaar) delete body.aadhaar;
      if (!body.pan) delete body.pan;
      const saved = await api<any>(edit ? `/employees/${code}` : '/employees', edit ? 'PUT' : 'POST', body);
      toast(edit ? 'Employee updated' : `Employee ${saved.employeeId} created`);
      go(`employees/${saved.employeeId}`);
    } catch (err) {
      if (err instanceof ApiError && err.fields) { setErrors(err.fields); toast('Please fix the highlighted fields', 'error'); } else toast(err instanceof ApiError ? err.message : 'Save failed', 'error');
    } finally { setBusy(false); }
  };

  const section = (title: string, children: React.ReactNode) => (
    <section className={`${card} p-5`}><h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">{title}</h2><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{children}</div></section>
  );
  const name = `${v.firstName} ${v.lastName}`.trim() || 'New employee';
  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <PageHeader title={edit ? `Edit ${existing.data?.fullName}` : 'Add Employee'} subtitle={edit ? `Employee ID ${code}` : 'Employee ID is generated automatically on save'} />
      {section('Basic Information', <>
        <Field label="Employee ID"><input className={inputCls} value={edit ? code : 'Auto-generated'} disabled readOnly /></Field>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Avatar name={name} src={v.profilePicture} size={56} />
          <div className="flex gap-2 items-center">
            <label className={`${btnGhost} cursor-pointer`}>Upload photo<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { set('profilePicture', await resize(f)); } catch (x: any) { toast(x.message, 'error'); } }} /></label>
            {v.profilePicture && <button type="button" className={btnGhost} onClick={() => set('profilePicture', '')}>Remove</button>}
          </div>
        </div>
        {text('firstName', 'First Name')}{text('middleName', 'Middle Name')}{text('lastName', 'Last Name')}
        {text('preferredName', 'Preferred Name')}{text('dateOfBirth', 'Date of Birth', { type: 'date' })}
        {select('gender', 'Gender', [{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }, { value: 'other', label: 'Other' }])}
        {text('officialEmail', 'Official Email', { type: 'email' })}{text('personalEmail', 'Personal Email', { type: 'email' })}{text('mobile', 'Mobile Number', { type: 'tel', placeholder: '9876543210' })}
      </>)}
      {section('Employment Information', <>
        {text('dateOfJoining', 'Date of Joining', { type: 'date' })}{text('confirmationDate', 'Confirmation Date', { type: 'date' })}
        {select('employmentStatus', 'Employment Status', [['active', 'Active'], ['probation', 'Probation'], ['notice_period', 'Notice Period'], ['resigned', 'Resigned'], ['terminated', 'Terminated'], ['inactive', 'Inactive']].map(([value, label]) => ({ value, label })))}
        {select('employeeTypeId', 'Employee Type', opt(m.employeeType, v.employeeTypeId))}{select('departmentId', 'Department', opt(m.department, v.departmentId))}
        {select('subDepartmentId', 'Sub-department', opt(m.subDepartment.filter((x) => x.parentId === v.departmentId), v.subDepartmentId))}
        {select('designationId', 'Designation', opt(m.designation, v.designationId))}{select('jobLevelId', 'Job Level / Band', opt(m.jobLevel, v.jobLevelId))}
        {select('locationId', 'Location', opt(m.location, v.locationId))}{select('businessUnitId', 'Business Unit', opt(m.businessUnit, v.businessUnitId))}
        {select('holidayCalendarId', 'Holiday Calendar', opt(m.calendar, v.holidayCalendarId))}
        {select('reportingManagerId', 'Reporting Manager', pplOpts)}{select('hrManagerId', 'HR Manager', pplOpts)}
      </>)}
      {section('Contact & Address', <>
        <Field label="Current Address" error={errors.currentAddress} className="sm:col-span-2 lg:col-span-3"><textarea rows={2} className={inputCls} value={v.currentAddress} onChange={(e) => set('currentAddress', e.target.value)} /></Field>
        <Field label="Permanent Address" error={errors.permanentAddress} className="sm:col-span-2 lg:col-span-3"><textarea rows={2} className={inputCls} value={v.permanentAddress} onChange={(e) => set('permanentAddress', e.target.value)} /></Field>
        {text('emergencyContactName', 'Emergency Contact Name')}{text('emergencyContactRelationship', 'Emergency Contact Relationship')}{text('emergencyContactPhone', 'Emergency Contact Phone', { type: 'tel' })}
      </>)}
      {section('Aadhaar and PAN', <>
        <Field label="Aadhaar Number" error={errors.aadhaar} hint={edit && existing.data?.sensitive?.aadhaar ? `On file: ${existing.data.sensitive.aadhaar}. Leave blank to keep.` : 'Encrypted before saving'}>
          <input className={inputCls} inputMode="numeric" autoComplete="off" value={v.aadhaar} onChange={(e) => set('aadhaar', e.target.value)} placeholder="12 digits" maxLength={14} />
        </Field>
        <Field label="PAN Number" error={errors.pan} hint={edit && existing.data?.sensitive?.pan ? `On file: ${existing.data.sensitive.pan}. Leave blank to keep.` : 'Encrypted before saving'}>
          <input className={inputCls} autoComplete="off" value={v.pan} onChange={(e) => set('pan', e.target.value.toUpperCase())} placeholder="ABCDE1234F" maxLength={10} />
        </Field>
      </>)}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhost} onClick={() => (edit ? go(`employees/${code}`) : go('employees'))}>Cancel</button>
        <button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : edit ? 'Save changes' : 'Create employee'}</button>
      </div>
    </form>
  );
};
