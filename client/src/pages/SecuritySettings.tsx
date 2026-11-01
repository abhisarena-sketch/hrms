import React, { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { btnPrimary, card, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useToast } from '../components/ui';

type Row = Record<string, any>;
export const SecuritySettingsPage: React.FC = () => {
  const toast = useToast();
  const s = useAsync(() => api<Row>('/system-settings/security'), []);
  const [v, setV] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { if (s.data) setV(s.data); }, [s.data]);
  if (s.loading && !v) return <Spinner />;
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!v) return null;
  const num = (k: string, label: string, hint: string) => <Field label={label} hint={hint} error={errors[k]}><input type="number" className={inputCls} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  const save = async () => {
    setErrors({});
    try { await api('/system-settings/security', 'PUT', v); toast('Security settings saved'); s.reload(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); }
  };
  return (
    <div className="space-y-4 max-w-2xl">
      <a href="#/system-settings/security-access" className="text-sm text-slate-500 hover:underline">← Security &amp; Access</a>
      <PageHeader title="Password & Sign-in Rules" subtitle="Applies to new passwords and new sign-ins. Existing passwords and sessions are not affected." />
      <div className={`${card} p-5 space-y-4`}>
        <p className="text-sm">Every password must contain an <b>upper case letter</b>, a <b>lower case letter</b> and a <b>symbol</b>, and be at least 9 characters. You can make the rules stricter, not looser.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {num('minLength', 'Minimum password length', '9 to 64')}
          {num('sessionHours', 'Stay signed in for (hours)', '1 to 24')}
          {num('maxFailedAttempts', 'Failed attempts before locking', '3 to 10')}
          {num('lockMinutes', 'Lock time (minutes)', '5 to 120')}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.requireDigit} onChange={(e) => setV({ ...v, requireDigit: e.target.checked })} />Also require a number</label>
        <button className={btnPrimary} onClick={save}>Save</button>
      </div>
    </div>);
};
