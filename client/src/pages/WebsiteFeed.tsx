import React, { useEffect, useState } from 'react';
import { api, ApiError, fmtDateTime } from '../api';
import { btnGhost, btnPrimary, card, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useConfirm, useToast } from '../components/ui';

type Row = Record<string, any>;
const msg = (x: unknown) => (x instanceof ApiError ? (x.fields ? Object.values(x.fields).join('. ') : x.message) : 'Something went wrong');

export const WebsiteFeedPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const s = useAsync(() => api<Row>('/hiring-config/website-feed'), []);
  const [v, setV] = useState<Row>({ enabled: false, url: '' });
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { if (s.data) setV({ enabled: s.data.enabled, url: s.data.url }); }, [s.data]);
  if (s.loading && !s.data) return <Spinner />;
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  const save = async (extra: Row = {}) => {
    setErrors({});
    try { const r = await api<Row>('/hiring-config/website-feed', 'PUT', { ...v, ...extra }); if (r.secret) setSecret(r.secret); toast('Saved'); s.reload(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(msg(x), 'error'); }
  };
  const act = async (path: string, ok: string) => { try { await api(`/hiring-config/website-feed/${path}`, 'POST', {}); toast(ok); } catch (x) { toast(msg(x), 'error'); } s.reload(); };
  const rotate = async () => { if (await confirm({ title: 'Create a new signing secret?', message: 'Your website must be updated with the new secret, or it will reject our messages.' })) save({ rotateSecret: true }); };
  const d = s.data!;
  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader title="Website Job Feed" subtitle="Send open jobs to your company website automatically when a job is published, unpublished or closed" />
      <div className={`${card} p-5 space-y-4`}>
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />Push jobs to my website</label>
        <Field label="Address on your website that receives jobs" error={errors.url} hint="Must be https. We send a POST with JSON."><input className={inputCls} placeholder="https://www.example.com/hooks/jobs" value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} /></Field>
        {secret && <div className="rounded-lg bg-amber-50 text-amber-900 p-3 text-sm space-y-1"><b>Signing secret (shown only now, copy it to your website):</b><code className="block break-all text-xs">{secret}</code></div>}
        <div className="flex flex-wrap gap-2"><button className={btnPrimary} onClick={() => save()}>Save</button>
          <button className={btnGhost} disabled={!d.url} onClick={() => act('test', 'The website received the test message')}>Send test</button>
          <button className={btnGhost} disabled={!d.url} onClick={() => act('sync', 'All open jobs were sent')}>Send all open jobs now</button>
          {d.secretSet && <button className={btnGhost} onClick={rotate}>New signing secret</button>}</div>
        {d.lastAt && <p className={`text-xs ${d.lastStatus === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>Last delivery {fmtDateTime(d.lastAt)}: {d.lastStatus === 'ok' ? 'delivered' : d.lastError}</p>}
      </div>
      <div className={`${card} p-5 text-sm space-y-2`}>
        <div className="font-medium">What your website receives</div>
        <p className="text-slate-600 dark:text-slate-300">A JSON body <code>{'{ event, sentAt, organization, jobs: [...] }'}</code>. Events: <code>job.published</code>, <code>job.unpublished</code>, <code>job.closed</code>, <code>jobs.sync</code>, <code>ping</code>. Each job has its title, department, location, work mode, description, openings and an apply link. Salary is never included.</p>
        <p className="text-slate-600 dark:text-slate-300">Check the <code>X-HRMS-Signature</code> header: <code>sha256=</code> followed by the HMAC-SHA256 of the raw body using your signing secret.</p>
      </div>
      <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500">{['When', 'Event', 'Jobs', 'Result'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{(d.deliveries || []).map((l: Row) => <tr key={l._id}><td className="px-3 py-2">{fmtDateTime(l.at)}</td><td className="px-3 py-2">{l.event}</td><td className="px-3 py-2">{l.jobCount}</td><td className={`px-3 py-2 ${l.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{l.ok ? `Delivered (${l.httpStatus})` : l.error}</td></tr>)}
          {!(d.deliveries || []).length && <tr><td className="px-3 py-4 text-slate-500" colSpan={4}>Nothing sent yet.</td></tr>}</tbody></table></div>
    </div>);
};
