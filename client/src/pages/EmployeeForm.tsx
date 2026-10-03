import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, ApiError, isoDate } from '../api';
import { btnGhost, btnPrimary, card, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useToast, Avatar } from '../components/ui';
import { go } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useMasters } from './Employees';

const ADDR = ['Address', 'City', 'State', 'Country', 'Pincode'];
const ADDR_KEYS = ['current', 'permanent'].flatMap((p) => ADDR.map((a) => p + a));
const EMPTY: Record<string, any> = {
  profilePicture: '', firstName: '', middleName: '', lastName: '', preferredName: '', dateOfBirth: '', gender: '', maritalStatus: '', bloodGroup: '', nationality: '',
  officialEmail: '', personalEmail: '', mobile: '', alternatePhone: '',
  dateOfJoining: '', confirmationDate: '', employmentStatus: 'active', employeeTypeId: '', departmentId: '', subDepartmentId: '', designationId: '', jobLevelId: '', locationId: '', businessUnitId: '', holidayCalendarId: '',
  reportingManagerId: '', hrManagerId: '', ...Object.fromEntries(ADDR_KEYS.map((k) => [k, ''])), permanentSameAsCurrent: false, emergencyContacts: [], aadhaar: '', pan: '',
};
const DATE_KEYS = ['dateOfBirth', 'dateOfJoining', 'confirmationDate'];
const REQUIRED = ['firstName', 'lastName', 'officialEmail', 'dateOfJoining'];
// What an employee may change on their own profile; everything else is HR-controlled (the server enforces this too)
const SELF = ['preferredName', 'personalEmail', 'mobile', 'alternatePhone', 'maritalStatus', 'bloodGroup', 'nationality', ...ADDR_KEYS, 'permanentSameAsCurrent', 'emergencyContacts', 'profilePicture', 'aadhaar', 'pan'];
const BLANK_CONTACT = { name: '', relationship: '', phone: '', alternatePhone: '', address: '' };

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
    setV(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, DATE_KEYS.includes(k) ? isoDate(e[k]) : e[k] ?? EMPTY[k]])));
  }
  if (!edit && !v) setV({ ...EMPTY });

  if (existing.error) return <ErrorState error={existing.error} onRetry={existing.reload} />;
  if (!v || masters.loading || !masters.data) return <Spinner />;
  const m = masters.data;
  const limited = edit && !existing.data?.canEdit; // an employee editing their own profile
  const locked = (k: string) => limited && !SELF.includes(k);
  const set = (k: string, val: any) => {
    const next = { ...v, [k]: val };
    // sub-departments belong to one department, so changing the department clears a stale choice
    if (k === 'departmentId' && !m.subDepartment.some((s) => s.id === next.subDepartmentId && s.parentId === val)) next.subDepartmentId = '';
    // while "same as current" is ticked the permanent address mirrors the current one
    if (next.permanentSameAsCurrent && (k === 'permanentSameAsCurrent' || k.startsWith('current'))) ADDR.forEach((a) => { next['permanent' + a] = next['current' + a]; });
    setV(next); setErrors({ ...errors, [k]: '', ...(k === 'departmentId' && { subDepartmentId: '' }) });
  };
  const text = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, off = false) => (
    <Field label={label} error={errors[k]} required={REQUIRED.includes(k)}>
      <input className={inputCls} value={v[k]} onChange={(e) => set(k, e.target.value)} disabled={off || locked(k)} {...props} />
    </Field>
  );
  const select = (k: string, label: string, opts: { value: string; label: string }[]) => (
    <Field label={label} error={errors[k]}>
      <select className={inputCls} value={v[k]} onChange={(e) => set(k, e.target.value)} disabled={locked(k)}>
        <option value="">Select…</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  );
  const plain = (xs: string[]) => xs.map((x) => ({ value: x, label: x[0].toUpperCase() + x.slice(1) }));
  const opt = (xs: { id: string; name: string; active: boolean }[], cur: string) => xs.filter((x) => x.active || x.id === cur).map((x) => ({ value: x.id, label: x.name }));
  const pplOpts = (people.data || []).filter((p) => p.id !== existing.data?.id).map((p) => ({ value: p.id, label: p.label }));
  const same = v.permanentSameAsCurrent;
  const contacts: (typeof BLANK_CONTACT)[] = v.emergencyContacts;
  const setContact = (i: number, k: string, val: string) => set('emergencyContacts', contacts.map((c, j) => (j === i ? { ...c, [k]: val } : c)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!limited) REQUIRED.forEach((k) => !String(v[k]).trim() && (errs[k] = 'Required'));
    if (v.officialEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.officialEmail)) errs.officialEmail = 'Invalid email';
    if (contacts.some((c) => (c.name || c.phone) && (!c.name.trim() || !c.phone.trim()))) errs.emergencyContacts = 'Each emergency contact needs a name and phone number';
    if (Object.keys(errs).length) { setErrors(errs); toast('Please fix the highlighted fields', 'error'); return; }
    setBusy(true);
    try {
      const body: Record<string, any> = { ...v, emergencyContacts: contacts.filter((c) => c.name.trim() || c.phone.trim()) };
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
  const addressBlock = (p: 'current' | 'permanent') => {
    const off = p === 'permanent' && same;
    return (<>
      <Field label={`${p === 'current' ? 'Current' : 'Permanent'} Address`} error={errors[p + 'Address']} className="sm:col-span-2 lg:col-span-3"><textarea rows={2} className={inputCls} value={v[p + 'Address']} disabled={off || locked(p + 'Address')} onChange={(e) => set(p + 'Address', e.target.value)} /></Field>
      {text(p + 'City', 'City', {}, off)}{text(p + 'State', 'State', {}, off)}{text(p + 'Country', 'Country', {}, off)}{text(p + 'Pincode', 'Pincode', { inputMode: 'numeric', maxLength: 10 }, off)}
    </>);
  };
  const name = `${v.firstName} ${v.lastName}`.trim() || 'New employee';
  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <PageHeader title={edit ? `Edit ${existing.data?.fullName}` : 'Add Employee'} subtitle={edit ? `Employee ID ${code}` : 'Employee ID is generated automatically on save'} />
      {section('Personal Information', <>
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
        {select('gender', 'Gender', plain(['male', 'female', 'other']))}
        {select('maritalStatus', 'Marital Status', plain(['single', 'married', 'divorced', 'widowed', 'other']))}
        {select('bloodGroup', 'Blood Group', ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((x) => ({ value: x, label: x })))}
        {text('nationality', 'Nationality')}
      </>)}
      {section('Contact Information', <>
        {text('officialEmail', 'Official Email', { type: 'email' })}{text('personalEmail', 'Personal Email', { type: 'email' })}
        {text('mobile', 'Mobile Number', { type: 'tel', placeholder: '9876543210' })}{text('alternatePhone', 'Alternate Phone Number', { type: 'tel' })}
      </>)}
      {section('Employment Information', <>
        {text('dateOfJoining', 'Date of Joining', { type: 'date' })}{text('confirmationDate', 'Confirmation Date', { type: 'date' })}
        {select('employmentStatus', 'Employment Status', [['active', 'Active'], ['probation', 'Probation'], ['notice_period', 'Notice Period'], ['on_hold', 'On Hold'], ['inactive', 'Inactive'], ['resigned', 'Resigned'], ['terminated', 'Terminated']].map(([value, label]) => ({ value, label })))}
        {select('employeeTypeId', 'Employee Type', opt(m.employeeType, v.employeeTypeId))}{select('departmentId', 'Department', opt(m.department, v.departmentId))}
        {select('subDepartmentId', 'Sub-department', opt(m.subDepartment.filter((x) => x.parentId === v.departmentId), v.subDepartmentId))}
        {select('designationId', 'Designation', opt(m.designation, v.designationId))}{select('jobLevelId', 'Job Level / Band', opt(m.jobLevel, v.jobLevelId))}
        {select('locationId', 'Location', opt(m.location, v.locationId))}{select('businessUnitId', 'Business Unit', opt(m.businessUnit, v.businessUnitId))}
        {select('holidayCalendarId', 'Holiday Calendar', opt(m.calendar, v.holidayCalendarId))}
        {select('reportingManagerId', 'Reporting Manager', pplOpts)}{select('hrManagerId', 'HR Manager', pplOpts)}
      </>)}
      {section('Current Address', addressBlock('current'))}
      {section('Permanent Address', <>
        <label className="sm:col-span-2 lg:col-span-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" checked={same} disabled={locked('permanentSameAsCurrent')} onChange={(e) => set('permanentSameAsCurrent', e.target.checked)} />Same as current address
        </label>
        {addressBlock('permanent')}
      </>)}
      <section className={`${card} p-5`}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Emergency Contacts</h2>
          <button type="button" className={btnGhost} disabled={contacts.length >= 5} onClick={() => set('emergencyContacts', [...contacts, { ...BLANK_CONTACT }])}><Plus className="w-4 h-4" />Add contact</button>
        </div>
        {errors.emergencyContacts && <p className="text-xs text-rose-600 dark:text-rose-400 mb-3" role="alert">{errors.emergencyContacts}</p>}
        {!contacts.length && <p className="text-sm text-slate-500 dark:text-slate-400">No emergency contacts yet.</p>}
        <div className="space-y-4">
          {contacts.map((c, i) => (
            <div key={i} className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
              <div className="flex items-center justify-between mb-2"><span className="text-xs font-medium text-slate-500">Contact {i + 1}</span>
                <button type="button" aria-label={`Remove contact ${i + 1}`} className="text-slate-500 hover:text-rose-600 cursor-pointer" onClick={() => set('emergencyContacts', contacts.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button></div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <Field label="Name" required><input className={inputCls} value={c.name} onChange={(e) => setContact(i, 'name', e.target.value)} /></Field>
                <Field label="Relationship"><input className={inputCls} value={c.relationship} onChange={(e) => setContact(i, 'relationship', e.target.value)} /></Field>
                <Field label="Phone" required><input className={inputCls} type="tel" value={c.phone} onChange={(e) => setContact(i, 'phone', e.target.value)} /></Field>
                <Field label="Alternate Phone"><input className={inputCls} type="tel" value={c.alternatePhone} onChange={(e) => setContact(i, 'alternatePhone', e.target.value)} /></Field>
                <Field label="Address" className="sm:col-span-2"><input className={inputCls} value={c.address} onChange={(e) => setContact(i, 'address', e.target.value)} /></Field>
              </div>
            </div>
          ))}
        </div>
      </section>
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
