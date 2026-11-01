import React, { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { btnGhost, btnPrimary, card, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useToast } from '../components/ui';

type Row = Record<string, any>;
const msg = (x: unknown) => (x instanceof ApiError ? (x.fields ? Object.values(x.fields).join('. ') : x.message) : 'Something went wrong');

export const EmailSettingsPage: React.FC = () => {
  const toast = useToast();
  const s = useAsync(() => api<Row>('/system-settings/email'), []);
  const [v, setV] = useState<Row | null>(null);
  const [password, setPassword] = useState('');
  const [to, setTo] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { if (s.data) setV(s.data); }, [s.data]);
  if (s.loading && !v) return <Spinner />;
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!v) return null;
  const set = (k: string, val: unknown) => setV({ ...v, [k]: val });
  const save = async () => {
    setErrors({});
    try { await api('/system-settings/email', 'PUT', { ...v, password }); setPassword(''); toast('Email settings saved'); s.reload(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(msg(x), 'error'); }
  };
  const test = async () => { try { await api('/system-settings/email/test', 'POST', { to }); toast('Test email sent'); } catch (x) { toast(msg(x), 'error'); } };
  return (
    <div className="space-y-4 max-w-2xl">
      <a href="#/system-settings/email-notifications" className="text-sm text-slate-500 hover:underline">← Email &amp; Notifications</a>
      <PageHeader title="Email Settings" subtitle="The mail server used for login links, offers, interview invitations and onboarding emails" />
      <div className={`${card} p-5 space-y-4`}>
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={v.enabled} onChange={(e) => set('enabled', e.target.checked)} />Send emails through this server</label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Mail server (SMTP host)" error={errors.host}><input className={inputCls} placeholder="smtp.example.com" value={v.host} onChange={(e) => set('host', e.target.value)} /></Field>
          <Field label="Port" error={errors.port}><input type="number" className={inputCls} value={v.port} onChange={(e) => set('port', e.target.value)} /></Field>
          <Field label="User name"><input className={inputCls} autoComplete="off" value={v.username} onChange={(e) => set('username', e.target.value)} /></Field>
          <Field label="Password" hint={v.passwordSet ? 'A password is saved. Leave blank to keep it.' : undefined}><input type="password" className={inputCls} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Send from (name)"><input className={inputCls} value={v.fromName} onChange={(e) => set('fromName', e.target.value)} /></Field>
          <Field label="Send from (address)" error={errors.fromEmail}><input type="email" className={inputCls} value={v.fromEmail} onChange={(e) => set('fromEmail', e.target.value)} /></Field>
          <Field label="Reply-to (optional)" error={errors.replyTo}><input type="email" className={inputCls} value={v.replyTo} onChange={(e) => set('replyTo', e.target.value)} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.secure} onChange={(e) => set('secure', e.target.checked)} />Use a secure connection from the start (usually port 465)</label>
        <button className={btnPrimary} onClick={save}>Save</button>
      </div>
      <div className={`${card} p-5 space-y-3`}>
        <div className="font-medium text-sm">Send a test email</div>
        <div className="flex flex-wrap gap-2"><input aria-label="Test address" placeholder="Your email address" className={`${inputCls} flex-1 min-w-48`} value={to} onChange={(e) => setTo(e.target.value)} /><button className={btnGhost} onClick={test}>Send test</button></div>
        <p className="text-xs text-slate-500">Save first. The mail server's own answer is shown if it refuses the message.</p>
      </div>
    </div>);
};
