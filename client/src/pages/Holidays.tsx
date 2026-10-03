import React, { useState } from 'react';
import { ArrowLeft, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, isoDate, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pill, RowActions, SearchBox, Spinner, STATUS_OPTS, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';

type Row = Record<string, any>;
const TYPES: Record<string, string> = { national: 'National Holiday', regional: 'Regional Holiday', company: 'Company Holiday', optional: 'Optional Holiday' };
const TYPE_OPTS = Object.entries(TYPES).map(([value, label]) => ({ value, label }));

const useLocations = () => useAsync(async () => (await api<Row[]>('/masters/location?status=active')).map((l) => ({ value: l.id as string, label: l.name as string })), []);

export const HolidayCalendarPage: React.FC = () => {
  const [openId, setOpenId] = useState<string | null>(null);
  return openId ? <CalendarDetail id={openId} onBack={() => setOpenId(null)} /> : <CalendarList onOpen={setOpenId} />;
};

const CalendarList: React.FC<{ onOpen: (id: string) => void }> = ({ onOpen }) => {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const editable = can('holidayCalendar');
  const locations = useLocations();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [f, setF] = useState({ status: '', locationId: '' });
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/holiday-calendars' + qs({ q: dq, ...f })), [dq, f]);
  const filtered = !!(dq || f.status || f.locationId);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit!.name.trim()) return setErrors({ name: 'Required' });
    try {
      const body = { name: edit!.name, year: edit!.year === '' ? '' : Number(edit!.year), locationId: edit!.locationId || '', active: edit!.active };
      const saved = await api<Row>(`/holiday-calendars${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', body);
      toast('Holiday calendar saved'); setEdit(null);
      if (!edit!.id) onOpen(saved.id); else reload();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(x instanceof ApiError ? x.message : 'Save failed', 'error'); }
  };
  const toggle = async (c: Row) => {
    if (c.active && !(await confirm({ title: 'Deactivate calendar', message: `"${c.name}" can no longer be assigned to employees. Employees already using it keep it.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/holiday-calendars/${c.id}`, 'PUT', { name: c.name, year: c.year ?? '', locationId: c.locationId || '', active: !c.active }); toast(`Calendar ${c.active ? 'deactivated' : 'activated'}`); reload(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Failed', 'error'); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Holiday Calendar" subtitle="Create a calendar per location and list its holidays" actions={editable && <button className={btnPrimary} onClick={() => { setErrors({}); setEdit({ name: '', year: new Date().getFullYear(), locationId: '', active: true }); }}><Plus className="w-4 h-4" />New Calendar</button>} />
      <div className="flex flex-wrap gap-2">
        <SearchBox value={q} onChange={setQ} label="Search calendars" />
        <FilterSelect label="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUS_OPTS} />
        <FilterSelect label="All locations" value={f.locationId} onChange={(v) => setF({ ...f, locationId: v })} options={locations.data || []} />
      </div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? (
          <EmptyState title={filtered ? 'No calendars match your search' : 'No holiday calendars yet'} hint={filtered ? 'Try clearing the search or filters.' : editable ? 'Create a calendar, then add its holidays.' : undefined} />
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Calendar', 'Year', 'Location', 'Holidays', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-2.5 font-medium"><button className="text-left text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer" onClick={() => onOpen(c.id)}>{c.name}</button>{c.isDefault && <span className="ml-2 text-[10px] uppercase text-indigo-600 dark:text-indigo-400">Default</span>}</td>
                <td className="px-4 py-2.5">{c.year || '—'}</td><td className="px-4 py-2.5">{c.location || 'All locations'}</td><td className="px-4 py-2.5">{c.holidayCount}</td>
                <td className="px-4 py-2.5"><Pill on={c.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5">{editable && <RowActions>
                  <IconBtn label={`Edit ${c.name}`} onClick={() => { setErrors({}); setEdit({ ...c, year: c.year ?? '', locationId: c.locationId || '' }); }}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`${c.active ? 'Deactivate' : 'Activate'} ${c.name}`} onClick={() => toggle(c)}><Power className="w-4 h-4" /></IconBtn>
                </RowActions>}</td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'New'} holiday calendar`} onClose={() => setEdit(null)} size="sm">
          <form onSubmit={save} className="space-y-4" noValidate>
            <Field label="Calendar Name" error={errors.name} required><input className={inputCls} autoFocus maxLength={80} value={edit.name} onChange={(e) => { setEdit({ ...edit, name: e.target.value }); setErrors({ ...errors, name: '' }); }} /></Field>
            <Field label="Year" error={errors.year}><input className={inputCls} type="number" min={2000} max={2100} value={edit.year} onChange={(e) => setEdit({ ...edit, year: e.target.value })} /></Field>
            <Field label="Location" error={errors.locationId} hint="Leave empty for a calendar that applies everywhere">
              <select className={inputCls} value={edit.locationId} onChange={(e) => setEdit({ ...edit, locationId: e.target.value })}><option value="">All locations</option>{(locations.data || []).map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select>
            </Field>
            {edit.id && <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active</label>}
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

const CalendarDetail: React.FC<{ id: string; onBack: () => void }> = ({ id, onBack }) => {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const editable = can('holidayCalendar');
  const locations = useLocations();
  const { data: cal, loading, error, reload } = useAsync(() => api<Row>(`/holiday-calendars/${id}`), [id]);
  const [typeF, setTypeF] = useState('');
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (loading && !cal) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const holidays = (cal!.holidays as Row[]).filter((h) => !typeF || h.type === typeF);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const miss: Record<string, string> = {};
    if (!edit!.name.trim()) miss.name = 'Required';
    if (!edit!.date) miss.date = 'Required';
    if (!edit!.type) miss.type = 'Select a type';
    if (Object.keys(miss).length) return setErrors(miss);
    try {
      await api(`/holiday-calendars/${id}/holidays${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', { name: edit!.name, date: edit!.date, type: edit!.type, locationId: edit!.locationId || '', description: edit!.description || '', active: edit!.active });
      toast(edit!.id ? 'Holiday updated' : 'Holiday added'); setEdit(null); reload();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(x instanceof ApiError ? x.message : 'Save failed', 'error'); }
  };
  const remove = async (h: Row) => {
    if (!(await confirm({ title: 'Delete holiday', message: `Remove "${h.name}" (${fmtDate(h.date)}) from this calendar?`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/holiday-calendars/${id}/holidays/${h.id}`, 'DELETE'); toast('Holiday deleted'); reload(); } catch (x) { toast(x instanceof ApiError ? x.message : 'Failed', 'error'); }
  };
  const open = (h?: Row) => { setErrors({}); setEdit(h ? { ...h, date: isoDate(h.date), locationId: h.locationId || '', description: h.description || '' } : { name: '', date: cal!.year ? `${cal!.year}-01-01` : '', type: 'national', locationId: '', description: '', active: true }); };

  return (
    <div className="space-y-4">
      <button className={`${btnGhost} !px-2`} onClick={onBack}><ArrowLeft className="w-4 h-4" />All calendars</button>
      <PageHeader title={cal!.name} subtitle={`${cal!.year ? cal!.year + ' · ' : ''}${cal!.location || 'All locations'} · ${cal!.active ? 'Active' : 'Inactive'}`} actions={editable && <button className={btnPrimary} onClick={() => open()}><Plus className="w-4 h-4" />Add Holiday</button>} />
      <FilterSelect label="All holiday types" value={typeF} onChange={setTypeF} options={TYPE_OPTS} />
      <div className={`${card} overflow-hidden`}>
        {!holidays.length ? <EmptyState title={typeF ? 'No holidays of this type' : 'No holidays yet'} hint={!typeF && editable ? 'Add the first holiday to this calendar.' : undefined} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Date', 'Holiday', 'Type', 'Location', 'Description', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{holidays.map((h) => (
              <tr key={h.id}>
                <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(h.date)}</td><td className="px-4 py-2.5 font-medium">{h.name}</td><td className="px-4 py-2.5 whitespace-nowrap">{TYPES[h.type]}</td>
                <td className="px-4 py-2.5">{h.location || 'All'}</td><td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{h.description || '—'}</td>
                <td className="px-4 py-2.5"><Pill on={h.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5">{editable && <RowActions>
                  <IconBtn label={`Edit ${h.name}`} onClick={() => open(h)}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`Delete ${h.name}`} danger onClick={() => remove(h)}><Trash2 className="w-4 h-4" /></IconBtn>
                </RowActions>}</td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} holiday`} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="space-y-4" noValidate>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Holiday Name" error={errors.name} required><input className={inputCls} autoFocus maxLength={100} value={edit.name} onChange={(e) => { setEdit({ ...edit, name: e.target.value }); setErrors({ ...errors, name: '' }); }} /></Field>
              <Field label="Date" error={errors.date} required><input type="date" className={inputCls} value={edit.date} onChange={(e) => { setEdit({ ...edit, date: e.target.value }); setErrors({ ...errors, date: '' }); }} /></Field>
              <Field label="Holiday Type" error={errors.type} required><select className={inputCls} value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>{TYPE_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
              <Field label="Location" error={errors.locationId} hint="Empty = the calendar's own scope"><select className={inputCls} value={edit.locationId} onChange={(e) => setEdit({ ...edit, locationId: e.target.value })}><option value="">All locations</option>{(locations.data || []).map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select></Field>
              <Field label="Description" className="sm:col-span-2" error={errors.description}><textarea rows={2} className={inputCls} maxLength={300} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active</label>
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};
